"""Regression tests for the second round of independent review findings."""
import importlib.util
from pathlib import Path

import pytest
from fastapi import HTTPException
from sqlalchemy import select

from app import security, seed, settings
from app.db import Base, SessionLocal, User

from .conftest import auth
from .test_flow import API, change, new_design, pay, submit


def test_cut_list_keeps_the_rules_of_the_approval(client, customer, admin_headers):
    conf = new_design(client, customer)
    order = submit(client, conf, customer).json()
    client.post(f"{API}/admin/orders/{order['id']}/review", json={}, headers=admin_headers)
    before = client.get(f"{API}/admin/orders/{order['id']}/cut-list", headers=admin_headers).json()
    rules = client.get(f"{API}/admin/rules/constraints", headers=admin_headers).json()["data"]
    client.put(f"{API}/admin/rules/constraints", json={**rules, "panel": rules["panel"] + 7}, headers=admin_headers)
    try:
        after = client.get(f"{API}/admin/orders/{order['id']}/cut-list", headers=admin_headers).json()
        assert after == before
    finally:
        client.put(f"{API}/admin/rules/constraints", json=rules, headers=admin_headers)


def test_revised_and_paid_order_has_a_cut_list(client, customer, admin_headers):
    conf = new_design(client, customer)
    order = submit(client, conf, customer).json()
    current = client.get(f"{API}/configurations/{conf['id']}", headers=admin_headers).json()
    change(client, current, "set_appearance", {"material": "walnut"}, admin_headers)
    order = client.post(f"{API}/admin/orders/{order['id']}/revision", json={}, headers=admin_headers).json()
    order = client.post(f"{API}/orders/{order['id']}/accept",
                        json={"version": 2, "quote_id": order["current"]["quote"]["id"]}, headers=customer).json()
    assert pay(client, order).json()["result"] == "paid"
    assert client.get(f"{API}/admin/orders/{order['id']}/cut-list", headers=admin_headers).status_code == 200


def test_rotating_the_admin_password_ends_old_logins(client, monkeypatch):
    email, old = settings.ADMIN_EMAIL, settings.ADMIN_PASSWORD
    login = lambda password: client.post(f"{API}/auth/login", json={"email": email, "password": password})
    token = login(old).json()["token"]
    with SessionLocal() as db:
        original = db.scalars(select(User).where(User.email == email.lower())).one().password_hash
    try:
        monkeypatch.setattr(settings, "ADMIN_PASSWORD", "a-new-admin-password")
        with SessionLocal() as db:
            seed.run(db)
        assert client.get(f"{API}/admin/orders", headers=auth(token)).status_code == 401
        assert login(old).status_code == 401
        assert login("a-new-admin-password").status_code == 200
    finally:
        with SessionLocal() as db:  # the original hash, so the shared admin login stays valid for other tests
            db.scalars(select(User).where(User.email == email.lower())).one().password_hash = original
            db.commit()


def test_ai_daily_ceiling_is_per_address_and_total(monkeypatch):
    monkeypatch.setattr(settings, "AI_DAILY_PER_IP", 2)
    monkeypatch.setattr(settings, "AI_DAILY_LIMIT", 3)
    monkeypatch.setattr(security, "_ai_calls", security.defaultdict(security.deque))
    monkeypatch.setattr(security, "client_ip", lambda request: request)
    security.limit_ai_daily("a", None)
    security.limit_ai_daily("a", None)
    with pytest.raises(HTTPException):
        security.limit_ai_daily("a", None)
    security.limit_ai_daily("b", None)  # one address cannot use up everyone's quota
    with pytest.raises(HTTPException) as caught:
        security.limit_ai_daily("c", None)
    assert caught.value.status_code == 429


def test_rejected_requests_do_not_use_the_ai_quota(client, monkeypatch):
    monkeypatch.setattr(security, "_ai_calls", security.defaultdict(security.deque))
    monkeypatch.setattr(settings, "AI_ENABLED", True)
    assert client.post(f"{API}/agent/chat", json={"config_id": "missing", "message": "x"}).status_code == 404
    assert not security._ai_calls["all"]


@pytest.mark.parametrize("token", ["99999999999999999999.9999999999.x", "1." + "9" * 5000 + ".x"])
def test_oversized_unsigned_token_is_401(client, token):
    assert client.get(f"{API}/orders", headers=auth(token)).status_code == 401


def test_adopt_stays_valid_only_while_later_revisions_keep_the_schema():
    """adopt compares a legacy database with today's models. Revisit it before adding a schema revision."""
    versions = Path(__file__).resolve().parents[1] / "migrations" / "versions"
    assert sorted(p.name[:4] for p in versions.glob("0*.py")) == ["0001", "0002", "0003", "0004", "0005"]


def test_row_level_security_covers_every_table(monkeypatch):
    path = Path(__file__).resolve().parents[1] / "migrations" / "versions" / "0002_row_level_security.py"
    spec = importlib.util.spec_from_file_location("rls", path)
    rls = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(rls)
    statements = []
    postgres = type("Bind", (), {"dialect": type("Dialect", (), {"name": "postgresql"})})
    monkeypatch.setattr(rls, "op", type("Op", (), {"get_bind": lambda self: postgres,
                                                   "execute": lambda self, sql: statements.append(sql)})())
    rls.upgrade()
    later_tables = set()
    for name in ("0003_crm.py", "0004_crm_interactions.py"):
        later = importlib.util.spec_from_file_location(name, path.with_name(name))
        module = importlib.util.module_from_spec(later)
        later.loader.exec_module(module)
        later_tables |= set(module.TABLES)
    # Every table is covered by the revision that created it (0003 and 0004 enable their own).
    assert set(rls.TABLES) | later_tables == set(Base.metadata.tables) | {"alembic_version"}
    assert len(statements) == len(rls.TABLES)
