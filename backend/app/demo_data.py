"""Fictional CRM data for a local demo: python -m app.demo_data

Runs the real flows in-process (register, design, submit, review, pay), so prices and stages come from the same
code as production. Development only, and it never repeats itself. All addresses are on example.com."""
import json
import os
import sys
from datetime import date, timedelta

from fastapi.testclient import TestClient
from sqlalchemy import func, select

from . import settings, workflow
from .db import SessionLocal, User
from .main import app

API = "/api/v1"
PASSWORD = "demo-pass-123"  # the demo customers are fictional and only exist in a development database
PEOPLE = [  # name, phone, how far the order goes
    ("דנה כהן", "050-1000001", "paid"),
    ("יוסי לוי", "+972-50-1000002", "payment"),
    ("מיכל אברהם", "050-1000003", "revision"),
    ("רון ביטון", "050-1000004", "review"),
    ("נועה פרידמן", "050-1000005", "review"),
    ("אורי דהן", "050-1000006", "lead"),
    ("שירה מזרחי", "050-1000007", "lead"),
    ("עומר שפירא", "050-1000008", "lost"),
    ("תמר גולן", "050-1000009", "dormant"),
]


def email(i: int) -> str:
    return f"demo-customer-{i + 1}@example.com"


def bearer(token: str) -> dict:
    return {"Authorization": f"Bearer {token}"}


def pay(client: TestClient, order: dict) -> None:
    ref = order["payment"]["url"].rsplit("/", 1)[1]
    body = json.dumps({"id": f"demo-{ref}", "type": "payment.succeeded", "ref": ref,
                       "amount": order["payment"]["amount"], "currency": "ILS"}).encode()
    client.post(f"{API}/payments/webhook", content=body, headers={"X-Signature": workflow.sign(body)}).raise_for_status()


def order_for(client: TestClient, headers: dict) -> dict:
    conf = client.post(f"{API}/configurations", json={"category": "wardrobe"}, headers=headers).json()
    seen = client.get(f"{API}/configurations/{conf['id']}", headers=headers).json()
    r = client.post(f"{API}/configurations/{conf['id']}/submit", headers=headers,
                    json={"expected_version": seen["version"], "expected_total": seen["quote"].get("total")})
    r.raise_for_status()
    return r.json()


def build(client: TestClient, admin: dict) -> int:
    made = 0
    for i, (name, phone, goes_to) in enumerate(PEOPLE):
        registered = client.post(f"{API}/auth/register", json={"name": name, "email": email(i), "phone": phone, "password": PASSWORD})
        registered.raise_for_status()
        body = registered.json()
        who, uid = bearer(body["token"]), body["user"]["id"]
        crm = f"{API}/admin/crm/customers/{uid}"
        if goes_to in ("paid", "payment", "revision", "review"):
            order = order_for(client, who)
            if goes_to == "revision":
                conf = client.get(f"{API}/configurations/{order['config_id']}", headers=admin).json()
                client.patch(f"{API}/configurations/{order['config_id']}", headers=admin, json={
                    "expected_version": conf["version"], "op": "set_dimensions", "args": {"height": 2450}}).raise_for_status()
                client.post(f"{API}/admin/orders/{order['id']}/revision", json={"notes": "הגובה עודכן להתאמה לתקרה"}, headers=admin).raise_for_status()
            elif goes_to in ("paid", "payment"):
                order = client.post(f"{API}/admin/orders/{order['id']}/review", json={"notes": "מאושר"}, headers=admin).json()
                if goes_to == "paid":
                    pay(client, order)
        patch = {"source": ["אתר", "המלצה", "אינסטגרם"][i % 3], "tags": [["vip"], [], ["דחוף", "דירה חדשה"]][i % 3]}
        if goes_to in ("lost", "dormant"):
            patch["stage_override"] = goes_to
        client.patch(crm, json=patch, headers=admin).raise_for_status()
        if goes_to != "lead":
            client.post(f"{crm}/notes", json={"body": "שיחת הכוונה ראשונה. מעדיף גימור אלון."}, headers=admin).raise_for_status()
        if goes_to in ("payment", "revision", "review", "lead"):
            due = date.today() + timedelta(days=-1 if i % 2 else 0)
            client.post(f"{crm}/tasks", json={"title": "להתקשר ללקוח", "due_on": due.isoformat()}, headers=admin).raise_for_status()
        client.post(f"{crm}/interactions", json={"kind": "call", "direction": "in", "summary": "התקשר לברר על ארון הזזה"},
                    headers=admin).raise_for_status()
        if goes_to in ("payment", "revision"):
            client.post(f"{crm}/interactions", json={"kind": "message", "summary": "נשלחה הצעת מחיר בווטסאפ", "follow_up_on":
                        (date.today() + timedelta(days=3)).isoformat()}, headers=admin).raise_for_status()
        made += 1
    for body in ({"name": "אילנה רוזן", "phone": "052-1000010", "source": "טלפון", "note": "התקשרה אחרי שראתה ארון אצל שכנים"},
                 {"name": "גיל אורבך", "phone": "052-1000011", "email": "demo-lead-gil@example.com", "source": "תערוכה", "tags": ["דירה חדשה"]}):
        client.post(f"{API}/admin/crm/customers", json=body, headers=admin).raise_for_status()  # typed in by hand, no password
        made += 1
    return made


def main() -> None:
    if not settings.IS_DEV:
        sys.exit("demo_data runs only with APP_ENV=development")
    if not settings.DATABASE_URL.startswith("sqlite") and os.environ.get("DEMO_DB_OK") != "1":
        sys.exit("demo_data writes only to a local SQLite file; set DEMO_DB_OK=1 to use another database you are sure is a demo")
    if not (settings.ADMIN_EMAIL and settings.ADMIN_PASSWORD):
        sys.exit("set ADMIN_EMAIL and ADMIN_PASSWORD in the environment first")
    with TestClient(app) as client:  # the context manager runs startup, so migrations and the admin account exist
        with SessionLocal() as db:
            have = db.scalar(select(func.count()).select_from(User).where(User.email.in_([email(i) for i in range(len(PEOPLE))])))
            if have == len(PEOPLE):
                print("demo data is already there; nothing was added")
                return
            if have:
                sys.exit("demo data is half there from an earlier failed run; use a fresh database")
        login = client.post(f"{API}/auth/login", json={"email": settings.ADMIN_EMAIL, "password": settings.ADMIN_PASSWORD})
        login.raise_for_status()
        print(f"added {build(client, bearer(login.json()['token']))} demo customers")


if __name__ == "__main__":
    main()
