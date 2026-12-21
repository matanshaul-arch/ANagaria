"""Run an isolated browser order journey against real local services."""
import os
from pathlib import Path
import socket
import subprocess
import sys
import tempfile
import time
import urllib.request

ROOT = Path(__file__).resolve().parents[1]


def free_port():
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


def wait_for(url, process):
    for _ in range(150):
        if process.poll() is not None:
            raise RuntimeError(f"Service exited: {url}")
        try:
            with urllib.request.urlopen(url, timeout=1):
                return
        except OSError:
            time.sleep(0.2)
    raise RuntimeError(f"Service did not start: {url}")


def frontend(port, api):
    from http.server import SimpleHTTPRequestHandler, HTTPServer
    import json

    class Handler(SimpleHTTPRequestHandler):
        def __init__(self, *args, **kwargs):
            super().__init__(*args, directory=str(ROOT / "frontend"), **kwargs)

        def do_GET(self):
            if self.path.split("?")[0] == "/js/env.js":
                data = ("window.APP_CONFIG = " + json.dumps({"apiUrl": api}) + ";").encode()
                self.send_response(200)
                self.send_header("Content-Type", "application/javascript")
                self.end_headers()
                self.wfile.write(data)
            else:
                super().do_GET()

    HTTPServer(("127.0.0.1", port), Handler).serve_forever()


def journey(front, api):
    from playwright.sync_api import sync_playwright, expect

    with sync_playwright() as playwright:
        browser = playwright.chromium.launch()
        customer = browser.new_context()
        page = customer.new_page()
        errors = []
        page.on("pageerror", lambda exc: errors.append(str(exc)))
        page.goto(front + "/designer.html?category=wardrobe")
        for _ in range(3):
            page.locator('[data-act="next"]').click()
        page.locator('[data-act="submit"]').click()
        page.locator('[data-mode="register"]').click()
        page.locator("#a-name").fill("לקוח בדיקה")
        page.locator("#a-email").fill("e2e-customer@example.com")
        page.locator("#a-phone").fill("0500000000")
        page.locator("#a-pass").fill("test-password-123")
        page.locator('.modal button[type="submit"]').click()
        page.get_by_text("נשלח לבדיקת הנגר", exact=False).wait_for()
        page.goto(front + "/account.html")
        page.locator('a[href*="account.html?order="]').first.click()
        expect(page.get_by_text("ההזמנה ממתינה לבדיקת הנגר.", exact=False)).to_be_visible()

        carpenter = browser.new_context()
        admin = carpenter.new_page()
        admin.on("pageerror", lambda exc: errors.append(str(exc)))
        admin.goto(front + "/admin.html")
        admin.locator("[data-login]").first.click()
        admin.locator('[data-mode="login"]').click()
        admin.locator("#a-email").fill("admin@example.com")
        admin.locator("#a-pass").fill("admin-pass-123")
        admin.locator('.modal button[type="submit"]').click()
        expect(admin.locator(".board-column")).to_have_count(4)
        admin.locator('input[name="to"]').fill("2000-01-01")
        admin.locator("#board-filter button").first.click()
        expect(admin.locator(".board-card")).to_have_count(0)
        admin.locator("[data-reset]").click()
        expect(admin.locator(".board-card")).to_have_count(1)
        admin.locator(".board-card a").first.click()
        admin.get_by_text("תיקון העיצוב ושליחת גרסה מתוקנת").click()
        admin.locator('[data-step="1"]').click()
        dimension = admin.locator('[data-dim="height"]')
        dimension.fill("245")
        dimension.dispatch_event("change")
        admin.locator('[data-step="4"]').click()
        admin.locator("#rev-note").fill("עדכון גובה לבדיקה")
        admin.locator('[data-act="revise"]').click()
        admin.locator("[data-cut-list]").wait_for(state="hidden")
        page.reload()
        page.locator("[data-accept]").click()
        page.get_by_text("מעבר לתשלום", exact=True).click()
        page.locator('button[value="succeeded"]').click()
        expect(page.get_by_text("התשלום התקבל.", exact=False)).to_be_visible()
        admin.goto(front + "/admin.html")
        expect(admin.locator(".board-card").first).to_be_visible()

        # CRM: find the customer, read the card, add a note and a follow-up task.
        admin.goto(front + "/admin.html?tab=crm")
        expect(admin.get_by_role("heading", name="ניהול לקוחות")).to_be_visible()
        expect(admin.locator(".crm-col")).to_have_count(7)  # the board opens first, one column per stage
        admin.get_by_role("button", name="דוחות").click()
        expect(admin.locator(".crm-kpis li")).to_have_count(7)
        admin.get_by_role("button", name="רשימה").click()
        admin.locator('#crm-filter input[name="q"]').fill("e2e-customer")
        admin.locator('#crm-filter input[name="q"]').press("Enter")
        admin.get_by_role("button", name="לקוח בדיקה").click()
        expect(admin.get_by_role("region", name="ציר זמן").get_by_text("התשלום התקבל")).to_be_visible()
        admin.locator("#crm-note").fill("ביקש שנתקשר בבוקר <b>x</b>")
        admin.get_by_role("button", name="הוספת הערה").click()
        expect(admin.get_by_text("ביקש שנתקשר בבוקר <b>x</b>", exact=True)).to_be_visible()  # shown as text
        admin.locator('#crm-task-form input[name="title"]').fill("לחזור ללקוח")
        admin.locator('#crm-task-form input[name="due_on"]').fill("2030-01-01")
        admin.get_by_role("button", name="הוספת משימה").click()
        task = admin.get_by_label("לחזור ללקוח")
        task.check()
        expect(admin.get_by_label("לחזור ללקוח")).to_be_checked()
        expect(admin.locator(".crm-done")).to_have_count(1)  # the card has been redrawn
        # contact log: shown as plain text, and a follow-up date makes a task
        admin.locator("#ct-summary").fill("שיחה על <i>ארון</i>")
        admin.locator("#ct-follow").fill("2030-02-02")
        admin.get_by_role("button", name="תיעוד קשר").click()
        expect(admin.get_by_text("שיחה על <i>ארון</i>", exact=True)).to_be_visible()
        expect(admin.get_by_label("מעקב: שיחה על <i>ארון</i>")).to_be_visible()
        # a lead typed in by hand opens on its own card, and sits in the lead column of the board
        admin.get_by_role("button", name="חזרה לרשימה").click() if admin.get_by_role("button", name="חזרה לרשימה").count() else None
        admin.goto(front + "/admin.html?tab=crm")
        admin.get_by_role("button", name="ליד חדש").click()
        admin.locator("#lead-name").fill("ליד ידני")
        admin.locator("#lead-phone").fill("052-7009999")
        admin.get_by_role("button", name="יצירת ליד").click()
        expect(admin.get_by_role("heading", name="ליד ידני")).to_be_visible()
        admin.goto(front + "/admin.html?tab=crm")
        expect(admin.locator('[aria-labelledby="col-lead"]').get_by_text("ליד ידני")).to_be_visible()
        if errors:
            raise AssertionError(errors)
        browser.close()


def main():
    api_port, web_port = free_port(), free_port()
    api, front = f"http://127.0.0.1:{api_port}", f"http://127.0.0.1:{web_port}"
    with tempfile.TemporaryDirectory(prefix="anagaria-e2e-") as temp:
        env = {**os.environ, "APP_ENV": "development", "DATABASE_URL": f"sqlite:///{temp}/test.db",
               "ADMIN_EMAIL": "admin@example.com", "ADMIN_PASSWORD": "admin-pass-123",
               "AI_ENABLED": "false", "CORS_ORIGINS": front, "PUBLIC_API_URL": api, "FRONTEND_URL": front}
        services = []
        try:
            services.append(subprocess.Popen([sys.executable, "-m", "uvicorn", "app.main:app", "--host", "127.0.0.1",
                                               "--port", str(api_port)], cwd=ROOT / "backend", env=env))
            services.append(subprocess.Popen([sys.executable, __file__, "--frontend", str(web_port), api], env=env))
            wait_for(api + "/health", services[0])
            wait_for(front + "/admin.html", services[1])
            journey(front, api)
        finally:
            for process in services:
                process.terminate()
            for process in services:
                process.wait(timeout=10)


if __name__ == "__main__":
    if len(sys.argv) > 1 and sys.argv[1] == "--frontend":
        frontend(int(sys.argv[2]), sys.argv[3])
    else:
        main()
