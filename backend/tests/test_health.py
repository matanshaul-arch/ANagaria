"""Infrastructure, schema and efficiency checks."""
import re
import subprocess
import sys
from pathlib import Path

import pytest
from sqlalchemy import event
from sqlalchemy.exc import IntegrityError

from app.db import Payment, SessionLocal, engine
from app.main import MAX_BODY_BYTES
from app.security import RateLimiter

from .test_flow import API, new_design, submit

ORIGIN = "http://localhost:5173"


def test_browser_may_use_every_method_the_frontend_calls(client):
    """The tests call the API directly, so only a preflight shows what a browser would block."""
    js = Path(__file__).resolve().parents[2] / "frontend" / "js"
    used = {m for f in js.glob("*.js") for m in re.findall(r'method: "([A-Z]+)"', f.read_text(encoding="utf-8"))}
    assert "DELETE" in used
    for method in used:
        r = client.options(f"{API}/admin/crm/notes/1", headers={"Origin": ORIGIN, "Access-Control-Request-Method": method})
        assert r.status_code == 200, method


def test_huge_request_is_refused_before_it_is_read(client):
    r = client.post(f"{API}/auth/login", content=b"x" * (MAX_BODY_BYTES + 1), headers={"Origin": ORIGIN})
    assert r.status_code == 413 and r.headers["access-control-allow-origin"] == ORIGIN
    assert client.post(f"{API}/auth/login", content=iter([b"{}"])).status_code == 411


def test_api_pages_are_closed_outside_development():
    code = "from app.main import app; print(app.docs_url, app.redoc_url, app.openapi_url)"
    out = subprocess.run([sys.executable, "-c", code], capture_output=True, text=True, cwd=Path(__file__).resolve().parents[1],
                         env={"APP_ENV": "production", "SECRET_KEY": "x", "PAYMENT_WEBHOOK_SECRET": "x", "PATH": "/usr/bin:/bin"})
    assert out.stdout.split() == ["None", "None", "None"], out.stderr


def queries(run) -> int:
    seen = []
    listener = lambda *args: seen.append(args[2])  # noqa: E731
    event.listen(engine, "before_cursor_execute", listener)
    try:
        assert run().status_code == 200
    finally:
        event.remove(engine, "before_cursor_execute", listener)
    return len(seen)


def test_order_lists_do_not_query_per_order(client, customer, admin_headers):
    lists = [lambda: client.get(f"{API}/orders", headers=customer), lambda: client.get(f"{API}/admin/orders", headers=admin_headers)]
    submit(client, new_design(client, customer), customer)
    before = [queries(run) for run in lists]
    for _ in range(3):
        submit(client, new_design(client, customer), customer)
    assert [queries(run) for run in lists] == before


def test_catalog_does_not_query_per_model(client):
    assert queries(lambda: client.get(f"{API}/catalog/models")) == 3


def test_database_refuses_a_second_open_payment(client, customer):
    order = submit(client, new_design(client, customer), customer).json()
    with SessionLocal() as db:
        row = dict(order_id=order["id"], quote_id=order["current"]["quote"]["id"], config_version=1, amount=1, currency="ILS", url="x")
        db.add_all([Payment(**row, provider_ref="t-old", status="superseded"), Payment(**row, provider_ref="t-1", status="pending")])
        db.flush()
        db.add(Payment(**row, provider_ref="t-2", status="pending"))
        with pytest.raises(IntegrityError):
            db.flush()
        db.rollback()


def test_rate_limiter_forgets_quiet_addresses(monkeypatch):
    limiter, clock = RateLimiter(5), [0.0]
    monkeypatch.setattr("app.security.time.monotonic", lambda: clock[0])
    monkeypatch.setattr(RateLimiter, "MAX_KEYS", 3)
    for i in range(4):
        limiter.check(f"ip{i}")
    clock[0] = 61
    limiter.check("new")
    assert set(limiter.hits) == {"new"}
