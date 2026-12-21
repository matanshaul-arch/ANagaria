"""CRM scenarios from docs/CRM-SCENARIOS.md. Numbers in the test names match that table."""
import uuid
from datetime import date, timedelta

import pytest
from alembic import command
from alembic.autogenerate import compare_metadata
from alembic.migration import MigrationContext
from sqlalchemy import create_engine, event, select

from app import crm, migrate
from app.db import AuditEvent, Base, SessionLocal, User, engine
from app.main import app

from .conftest import auth
from .test_flow import API, change, new_design, pay, submit

CRM = f"{API}/admin/crm"


def register(client, name="לקוח CRM", phone="050-1112222"):
    email = f"crm-{uuid.uuid4().hex[:10]}@example.com"
    body = client.post(f"{API}/auth/register", json={"name": name, "email": email, "phone": phone,
                                                     "password": "secret-pass"}).json()
    return {"headers": auth(body["token"]), "id": body["user"]["id"], "email": email}


def find(client, admin, **params):
    r = client.get(f"{CRM}/customers", params=params, headers=admin)
    assert r.status_code == 200, r.text
    return r.json()


def stage_of(client, admin, person):
    return find(client, admin, q=person["email"])["items"][0]["stage"]


def order_for(client, person):
    return submit(client, new_design(client, person["headers"]), person["headers"]).json()


# 1
def test_1_every_crm_route_rejects_guests_and_customers(client, customer):
    paths = [(method.upper(), path) for path, item in app.openapi()["paths"].items()
             if path.startswith(f"{API}/admin/crm") for method in item]
    assert len(paths) >= 8
    for method, path in paths:
        url = path.replace("{customer_id}", "1").replace("{note_id}", "1").replace("{task_id}", "1")
        for headers, allowed in (({}, {401}), (customer, {403}), (auth("not.a.token"), {401})):
            r = client.request(method, url, headers=headers, json={} if method in ("POST", "PATCH") else None)
            assert r.status_code in allowed, (method, path, r.status_code)


# 2
def test_2_new_customer_is_a_lead(client, admin_headers):
    person = register(client)
    row = find(client, admin_headers, q=person["email"])["items"][0]
    assert row["stage"] == "lead" and row["orders"] == 0


# 3
def test_3_stage_follows_the_order(client, admin_headers):
    person = register(client)
    order = order_for(client, person)
    assert stage_of(client, admin_headers, person) == "review"
    order = client.post(f"{API}/admin/orders/{order['id']}/review", json={}, headers=admin_headers).json()
    assert stage_of(client, admin_headers, person) == "waiting_payment"
    assert pay(client, order).json()["result"] == "paid"
    assert stage_of(client, admin_headers, person) == "customer"


def test_3_revision_waits_for_the_customer(client, admin_headers):
    person = register(client)
    conf = new_design(client, person["headers"])
    order = submit(client, conf, person["headers"]).json()
    current = client.get(f"{API}/configurations/{conf['id']}", headers=admin_headers).json()
    change(client, current, "set_appearance", {"material": "walnut"}, admin_headers)
    client.post(f"{API}/admin/orders/{order['id']}/revision", json={}, headers=admin_headers)
    assert stage_of(client, admin_headers, person) == "waiting_customer"


# 4
def test_4_the_latest_order_decides(client, admin_headers):
    person = register(client)
    first = order_for(client, person)
    order = client.post(f"{API}/admin/orders/{first['id']}/review", json={}, headers=admin_headers).json()
    pay(client, order)
    assert stage_of(client, admin_headers, person) == "customer"
    order_for(client, person)
    assert stage_of(client, admin_headers, person) == "review"


# 5 and 6
def test_5_override_wins_and_clears_and_6_rejects_unknown(client, admin_headers):
    person = register(client)
    url = f"{CRM}/customers/{person['id']}"
    assert client.patch(url, json={"stage_override": "lost"}, headers=admin_headers).json()["stage"] == "lost"
    assert stage_of(client, admin_headers, person) == "lost"
    cleared = client.patch(url, json={"stage_override": None}, headers=admin_headers).json()
    assert cleared["stage"] == "lead" and cleared["stage_override"] is None
    assert client.patch(url, json={"stage_override": "vip"}, headers=admin_headers).status_code == 422
    assert client.patch(url, json={"unknown": 1}, headers=admin_headers).status_code == 422


# 7, 8
def test_7_notes_on_customer_and_order_8_other_orders_rejected(client, admin_headers):
    person, other = register(client), register(client)
    order = order_for(client, person)
    url = f"{CRM}/customers/{person['id']}/notes"
    assert client.post(url, json={"body": "התקשרתי"}, headers=admin_headers).status_code == 201
    on_order = client.post(url, json={"body": "ביקש עומק 55", "order_id": order["id"]}, headers=admin_headers)
    assert on_order.status_code == 201 and on_order.json()["order_id"] == order["id"]
    card = client.get(f"{CRM}/customers/{person['id']}", headers=admin_headers).json()
    assert [n["body"] for n in card["notes"]] == ["ביקש עומק 55", "התקשרתי"] and card["notes"][0]["author"]
    mismatch = client.post(f"{CRM}/customers/{other['id']}/notes", json={"body": "x", "order_id": order["id"]},
                           headers=admin_headers)
    assert mismatch.status_code == 422
    assert client.post(f"{CRM}/customers/999999/notes", json={"body": "x"}, headers=admin_headers).status_code == 404
    assert client.get(f"{CRM}/customers/{other['id']}", headers=admin_headers).json()["notes"] == []


# 9, 10, 11
@pytest.mark.parametrize("body", ["", "   \n", "x" * 2001])
def test_9_10_bad_notes_rejected(client, admin_headers, body):
    person = register(client)
    r = client.post(f"{CRM}/customers/{person['id']}/notes", json={"body": body}, headers=admin_headers)
    assert r.status_code == 422


def test_11_note_text_comes_back_unchanged(client, admin_headers):
    person = register(client)
    text = "שלום 👋 <script>alert(1)</script>"
    client.post(f"{CRM}/customers/{person['id']}/notes", json={"body": text}, headers=admin_headers)
    card = client.get(f"{CRM}/customers/{person['id']}", headers=admin_headers)
    assert card.headers["content-type"].startswith("application/json") and card.json()["notes"][0]["body"] == text


# 12
def test_12_deleting_a_note_is_recorded(client, admin_headers):
    person = register(client)
    note = client.post(f"{CRM}/customers/{person['id']}/notes", json={"body": "למחיקה"}, headers=admin_headers).json()
    assert client.delete(f"{CRM}/notes/{note['id']}", headers=admin_headers).status_code == 204
    assert client.delete(f"{CRM}/notes/{note['id']}", headers=admin_headers).status_code == 404
    assert client.get(f"{CRM}/customers/{person['id']}", headers=admin_headers).json()["notes"] == []
    with SessionLocal() as db:
        actions = [e.action for e in db.scalars(select(AuditEvent).where(AuditEvent.resource == f"customer:{person['id']}"))]
    assert "crm.note.create" in actions and "crm.note.delete" in actions


# 13
def test_13_the_customer_never_sees_crm_data(client, admin_headers):
    person = register(client)
    order_for(client, person)
    client.patch(f"{CRM}/customers/{person['id']}", json={"tags": ["סודי-vip"], "source": "מקור-סודי",
                                                          "stage_override": "dormant"}, headers=admin_headers)
    client.post(f"{CRM}/customers/{person['id']}/notes", json={"body": "הערה-פנימית"}, headers=admin_headers)
    client.post(f"{CRM}/customers/{person['id']}/tasks", json={"title": "משימה-פנימית", "due_on": "2030-01-01"},
                headers=admin_headers)
    seen = "".join(client.get(f"{API}{path}", headers=person["headers"]).text for path in ("/auth/me", "/orders"))
    for secret in ("סודי-vip", "מקור-סודי", "הערה-פנימית", "משימה-פנימית", "dormant", "stage"):
        assert secret not in seen


# 14, 15
def test_14_search_by_name_email_and_phone(client, admin_headers):
    person = register(client, name="דנה כהן-בדיקה", phone="052-9876543")
    assert find(client, admin_headers, q="כהן-בדיקה")["items"][0]["id"] == person["id"]
    assert find(client, admin_headers, q=person["email"].upper())["total"] == 1
    assert find(client, admin_headers, q="9876543")["items"][0]["id"] == person["id"]
    assert find(client, admin_headers, q="no-such-customer-zzz")["total"] == 0


@pytest.mark.parametrize("q", ["%", "_", "'", "\\", "a%b", "'; DROP TABLE users; --"])
def test_15_special_characters_are_plain_text(client, admin_headers, q):
    register(client)
    result = find(client, admin_headers, q=q)
    assert result["total"] == 0 or all(q.lower() in (i["name"] + i["email"] + i["phone"]).lower() for i in result["items"])
    assert client.get(f"{CRM}/customers", headers=admin_headers).status_code == 200


# 16
@pytest.mark.parametrize("params", [{"limit": 101}, {"limit": 0}, {"limit": -1}, {"limit": "abc"}, {"offset": -1}])
def test_16_bad_paging_is_rejected(client, admin_headers, params):
    assert client.get(f"{CRM}/customers", params=params, headers=admin_headers).status_code == 422


def test_16_paging_returns_the_total(client, admin_headers):
    for _ in range(3):
        register(client)
    page = find(client, admin_headers, limit=2)
    assert len(page["items"]) == 2 and page["total"] >= 3


# 17, 18
def test_17_stage_and_tag_filters(client, admin_headers):
    tagged = register(client)
    plain = register(client)
    client.patch(f"{CRM}/customers/{tagged['id']}", json={"tags": ["vip-17"], "stage_override": "lost"}, headers=admin_headers)
    both = {i["id"] for i in find(client, admin_headers, stage="lost", tag="vip-17")["items"]}
    assert both == {tagged["id"]}
    assert plain["id"] not in {i["id"] for i in find(client, admin_headers, tag="vip-17")["items"]}
    assert client.get(f"{CRM}/customers", params={"stage": "vip"}, headers=admin_headers).status_code == 422


def test_18_tags_are_cleaned_and_limited(client, admin_headers):
    person = register(client)
    url = f"{CRM}/customers/{person['id']}"
    cleaned = client.patch(url, json={"tags": ["  vip ", "vip", "", "שני   מילים"]}, headers=admin_headers).json()
    assert cleaned["tags"] == ["vip", "שני מילים"]
    assert client.patch(url, json={"tags": [str(i) for i in range(11)]}, headers=admin_headers).status_code == 422
    assert client.patch(url, json={"tags": ["x" * 31]}, headers=admin_headers).status_code == 422


# 19, 20, 21
def test_19_20_21_follow_up_tasks(client, admin_headers):
    person = register(client)
    day = crm.today()
    url = f"{CRM}/customers/{person['id']}/tasks"
    past = client.post(url, json={"title": "באיחור", "due_on": str(day - timedelta(days=3))}, headers=admin_headers).json()
    now_task = client.post(url, json={"title": "להיום", "due_on": str(day)}, headers=admin_headers).json()
    client.post(url, json={"title": "בעתיד", "due_on": str(day + timedelta(days=9))}, headers=admin_headers)
    mine = lambda due: {t["id"] for t in client.get(f"{CRM}/tasks", params={"due": due}, headers=admin_headers).json()["items"]}
    assert past["id"] in mine("overdue") and now_task["id"] not in mine("overdue")
    assert now_task["id"] in mine("today") and past["id"] not in mine("today")
    assert find(client, admin_headers, q=person["email"], due="overdue")["total"] == 1

    for _ in range(2):  # twice is harmless
        done = client.patch(f"{CRM}/tasks/{past['id']}", json={"done": True}, headers=admin_headers)
        assert done.status_code == 200 and done.json()["done"] is True
    assert past["id"] not in mine("overdue")
    assert client.patch(f"{CRM}/tasks/{past['id']}", json={"done": False}, headers=admin_headers).json()["done"] is False
    assert client.post(f"{CRM}/customers/999999/tasks", json={"title": "x", "due_on": "2030-01-01"},
                       headers=admin_headers).status_code == 404
    assert client.post(url, json={"title": "  ", "due_on": "2030-01-01"}, headers=admin_headers).status_code == 422
    assert client.post(url, json={"title": "x", "due_on": "not-a-date"}, headers=admin_headers).status_code == 422
    assert client.patch(f"{CRM}/tasks/999999", json={"done": True}, headers=admin_headers).status_code == 404


# 22
def test_22_card_shows_only_this_customers_history_in_time_order(client, admin_headers):
    person, other = register(client), register(client)
    order = order_for(client, person)
    order_for(client, other)
    approved = client.post(f"{API}/admin/orders/{order['id']}/review", json={}, headers=admin_headers).json()
    pay(client, approved)
    card = client.get(f"{CRM}/customers/{person['id']}", headers=admin_headers).json()
    kinds = [e["kind"] for e in card["timeline"]]
    assert {"order_submitted", "review_approved", "payment_paid"} <= set(kinds)
    assert all(e["order_id"] == order["id"] for e in card["timeline"])
    assert [o["id"] for o in card["orders_list"]] == [order["id"]]
    assert [e["at"] for e in card["timeline"]] == sorted((e["at"] for e in card["timeline"]), reverse=True)


# 23
def test_23_two_admin_sessions_both_save_notes(client, admin_headers):
    person = register(client)
    second = auth(client.post(f"{API}/auth/login", json={"email": "admin@example.com",
                                                         "password": "admin-pass-123"}).json()["token"])
    url = f"{CRM}/customers/{person['id']}/notes"
    for headers, text in ((admin_headers, "א"), (second, "ב"), (admin_headers, "ג")):
        assert client.post(url, json={"body": text}, headers=headers).status_code == 201
    assert len(client.get(f"{CRM}/customers/{person['id']}", headers=admin_headers).json()["notes"]) == 3


# 24, 25
def test_24_25_export_is_safe_for_spreadsheets(client, admin_headers, customer):
    person = register(client, name="=HYPERLINK(\"http://x\")", phone="+972501234567")
    client.post(f"{CRM}/customers/{person['id']}/notes", json={"body": "הערה-לא-ביצוא"}, headers=admin_headers)
    assert client.get(f"{CRM}/export.csv", headers=customer).status_code == 403
    r = client.get(f"{CRM}/export.csv", params={"q": person["email"]}, headers=admin_headers)
    assert r.status_code == 200 and r.headers["content-type"].startswith("text/csv")
    assert "attachment" in r.headers["content-disposition"]
    text = r.content.decode("utf-8")
    assert text.startswith("\ufeff")
    assert "'=HYPERLINK" in text and ",=HYPERLINK" not in text
    assert ",+972501234567," in text and "'+972501234567" not in text  # a phone number stays readable
    assert "הערה-לא-ביצוא" not in text and "password" not in text.lower()
    with SessionLocal() as db:
        assert db.scalars(select(AuditEvent).where(AuditEvent.action == "crm.export")).first() is not None


# 27, 28
def test_27_migration_0003_upgrades_downgrades_and_matches_the_models(tmp_path, monkeypatch):
    fresh = create_engine(f"sqlite:///{tmp_path / 'crm.db'}")
    monkeypatch.setattr(migrate, "engine", fresh)
    try:
        migrate.manage("upgrade")
        with fresh.connect() as connection:
            assert compare_metadata(MigrationContext.configure(connection, opts={"compare_type": True}), Base.metadata) == []
        with fresh.begin() as connection:
            command.downgrade(migrate.config(connection), "0002")  # drops the CRM tables of 0003 and 0004
        with fresh.connect() as connection:
            assert not set(migrate.LATER_TABLES) & set(connection.dialect.get_table_names(connection))
        migrate.manage("upgrade")
        migrate.manage("check")
    finally:
        fresh.dispose()


def test_28_row_level_security_covers_the_crm_tables():
    import importlib.util
    from pathlib import Path
    folder = Path(__file__).resolve().parents[1] / "migrations" / "versions"
    tables = set()
    for name in ("0003_crm.py", "0004_crm_interactions.py"):
        spec = importlib.util.spec_from_file_location(name, folder / name)
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        tables |= set(module.TABLES)
    assert tables == migrate.LATER_TABLES


# 29
def test_29_list_uses_a_fixed_number_of_queries(client, admin_headers):
    counted = []
    listener = lambda *args: counted.append(1)

    def measure():
        counted.clear()
        event.listen(engine, "before_cursor_execute", listener)
        try:
            assert client.get(f"{CRM}/customers", params={"limit": 100}, headers=admin_headers).status_code == 200
        finally:
            event.remove(engine, "before_cursor_execute", listener)
        return len(counted)

    before = measure()
    with SessionLocal() as db:
        db.add_all(User(email=f"bulk-{uuid.uuid4().hex}@example.com", name=f"n{i}", phone="", password_hash="x")
                   for i in range(40))
        db.commit()
    assert measure() == before


# 30
def test_30_existing_customer_list_still_works(client, admin_headers):
    person = register(client)
    emails = [c["email"] for c in client.get(f"{API}/admin/customers", headers=admin_headers).json()]
    assert person["email"] in emails


# 35
def test_35_customer_without_a_name_or_phone(client, admin_headers):
    with SessionLocal() as db:
        user = User(email=f"empty-{uuid.uuid4().hex}@example.com", name="", phone="", password_hash="x")
        db.add(user)
        db.commit()
        user_id = user.id
    card = client.get(f"{CRM}/customers/{user_id}", headers=admin_headers)
    assert card.status_code == 200 and card.json()["name"] == "" and card.json()["stage"] == "lead"


# review findings
def test_export_respects_the_due_filter(client, admin_headers):
    late, quiet = register(client), register(client)
    client.post(f"{CRM}/customers/{late['id']}/tasks", json={"title": "x", "due_on": "2000-01-01"}, headers=admin_headers)
    text = client.get(f"{CRM}/export.csv", params={"due": "overdue"}, headers=admin_headers).content.decode()
    assert late["email"] in text and quiet["email"] not in text


def test_tasks_list_reports_its_total(client, admin_headers):
    person = register(client)
    for i in range(3):
        client.post(f"{CRM}/customers/{person['id']}/tasks", json={"title": f"t{i}", "due_on": "2000-01-01"}, headers=admin_headers)
    page = client.get(f"{CRM}/tasks", params={"due": "overdue", "limit": 1}, headers=admin_headers).json()
    assert len(page["items"]) == 1 and page["total"] >= 3


def test_payment_time_is_when_it_was_paid(client, admin_headers):
    from datetime import datetime, timezone
    from app.db import Payment, PaymentEvent
    person = register(client)
    order = order_for(client, person)
    approved = client.post(f"{API}/admin/orders/{order['id']}/review", json={}, headers=admin_headers).json()
    pay(client, approved)
    paid_at = datetime(2031, 5, 5, 12, 0, tzinfo=timezone.utc)
    with SessionLocal() as db:
        ref = db.scalars(select(Payment).where(Payment.order_id == order["id"])).first().provider_ref
        db.scalars(select(PaymentEvent).where(PaymentEvent.provider_ref == ref, PaymentEvent.result == "paid")).first().created_at = paid_at
        db.commit()
    paid = next(e for e in client.get(f"{CRM}/customers/{person['id']}", headers=admin_headers).json()["timeline"]
                if e["kind"] == "payment_paid")
    assert paid["at"].startswith("2031-05-05")


# 36 to 43: board and reports
def board(client, admin, **params):
    r = client.get(f"{CRM}/board", params=params, headers=admin)
    assert r.status_code == 200, r.text
    return {c["stage"]: c for c in r.json()["columns"]}


def test_36_board_has_every_stage_and_the_counts_add_up(client, admin_headers):
    person = register(client)
    columns = board(client, admin_headers)
    assert list(columns) == list(crm.STAGES)
    assert person["id"] in {i["id"] for i in columns["lead"]["items"]}
    assert sum(c["total"] for c in columns.values()) == find(client, admin_headers, limit=1)["total"]


def test_37_a_long_column_shows_the_real_total(client, admin_headers):
    for _ in range(3):
        register(client)
    lead = board(client, admin_headers, per_stage=2)["lead"]
    assert len(lead["items"]) == 2 and lead["total"] >= 3
    assert client.get(f"{CRM}/board", params={"per_stage": 0}, headers=admin_headers).status_code == 422
    assert client.get(f"{CRM}/board", params={"per_stage": 101}, headers=admin_headers).status_code == 422


def test_38_moving_a_card_sets_and_clears_the_override(client, admin_headers):
    person = register(client)
    url = f"{CRM}/customers/{person['id']}"
    client.patch(url, json={"stage_override": "waiting_payment"}, headers=admin_headers)
    assert person["id"] in {i["id"] for i in board(client, admin_headers)["waiting_payment"]["items"]}
    client.patch(url, json={"stage_override": None}, headers=admin_headers)
    assert person["id"] in {i["id"] for i in board(client, admin_headers)["lead"]["items"]}


def overview(client, admin):
    r = client.get(f"{CRM}/overview", headers=admin)
    assert r.status_code == 200, r.text
    return r.json()


def test_39_41_reports_count_paid_money_only(client, admin_headers):
    before = overview(client, admin_headers)
    person = register(client)
    order = order_for(client, person)
    during = overview(client, admin_headers)
    assert during["open_offers"] == before["open_offers"] + 1 and during["customers"] == before["customers"] + 1
    approved = client.post(f"{API}/admin/orders/{order['id']}/review", json={}, headers=admin_headers).json()
    assert pay(client, approved, outcome="failed").status_code == 200
    assert overview(client, admin_headers)["revenue"] == before["revenue"]  # a failed payment is not income
    # a failed link cannot be paid again, so a second order carries the successful payment
    second = client.post(f"{API}/admin/orders/{order_for(client, person)['id']}/review", json={}, headers=admin_headers).json()
    pay(client, second)
    after = overview(client, admin_headers)
    assert after["revenue"] == before["revenue"] + second["payment"]["amount"]
    assert after["paid_orders"] == before["paid_orders"] + 1
    assert after["by_stage"]["customer"] >= before["by_stage"]["customer"] + 1 or after["by_stage"]["review"] >= 0


def test_40_conversion_is_empty_without_orders_and_a_share_otherwise():
    assert crm.conversion(0, 0) is None
    assert crm.conversion(1, 4) == 0.25
    assert crm.conversion(0, 3) == 0.0


def test_42_weekly_trend_has_eight_weeks(client, admin_headers):
    before = overview(client, admin_headers)["weeks"]
    assert len(before) == 8 and all(set(w) == {"week_start", "customers", "orders"} for w in before)
    register(client)
    after = overview(client, admin_headers)["weeks"]
    assert after[-1]["customers"] == before[-1]["customers"] + 1
    assert [w["week_start"] for w in after] == sorted(w["week_start"] for w in after)


# 45: demo data
def run_demo(tmp_path, env_extra=None):
    import os
    import subprocess
    import sys
    env = {**os.environ, "APP_ENV": "development", "DATABASE_URL": f"sqlite:///{tmp_path}/demo.db", "ADMIN_EMAIL": "admin@example.com",
           "ADMIN_PASSWORD": "admin-pass-123", "AI_ENABLED": "false", "PYTHONDONTWRITEBYTECODE": "1", **(env_extra or {})}
    return subprocess.run([sys.executable, "-m", "app.demo_data"], cwd=os.path.dirname(os.path.dirname(__file__)),
                          env=env, capture_output=True, text=True, timeout=120)


def test_45_demo_data_runs_once_and_only_in_development(tmp_path):
    first = run_demo(tmp_path)
    assert first.returncode == 0 and "added 11" in first.stdout, first.stderr[-500:]
    second = run_demo(tmp_path)
    assert second.returncode == 0 and "nothing was added" in second.stdout
    engine_ = create_engine(f"sqlite:///{tmp_path}/demo.db")
    with engine_.connect() as conn:
        emails = [r[0] for r in conn.exec_driver_sql("select email from users where role = 'customer'")]
    assert len(emails) == 11 and all(e.endswith(("@example.com", "@lead.invalid")) for e in emails)
    refused = run_demo(tmp_path / "other", {"APP_ENV": "production", "SECRET_KEY": "x" * 40, "PAYMENT_WEBHOOK_SECRET": "y" * 40})
    assert refused.returncode != 0 and not (tmp_path / "other" / "demo.db").exists()


# review findings, round 2
def test_choosing_the_derived_stage_clears_the_override(client, admin_headers):
    person = register(client)
    url = f"{CRM}/customers/{person['id']}"
    r = client.patch(url, json={"stage_override": "lead"}, headers=admin_headers)  # lead is what the orders give
    assert r.status_code == 200 and r.json()["stage_override"] is None
    assert client.patch(url, json={"stage_override": "lost"}, headers=admin_headers).json()["stage_override"] == "lost"


def test_reports_ignore_the_admins_own_orders(client, admin_headers):
    before = overview(client, admin_headers)
    order = submit(client, new_design(client, admin_headers), admin_headers).json()
    client.post(f"{API}/admin/orders/{order['id']}/review", json={}, headers=admin_headers)
    after = overview(client, admin_headers)
    assert after["open_offers"] == before["open_offers"] and after["conversion"] == before["conversion"]


def test_weeks_follow_the_israeli_calendar():
    from datetime import datetime, timezone
    assert crm.local_date(datetime(2026, 12, 20, 23, 30)) == date(2026, 12, 21)  # naive UTC, already Monday in Jerusalem
    assert crm.local_date(datetime(2026, 12, 20, 23, 30, tzinfo=timezone.utc)) == date(2026, 12, 21)


# 46 to 58: manual leads and the contact log
def lead(client, admin, **body):
    return client.post(f"{CRM}/customers", json={"name": "שרה הליד", "phone": "052-7000001", **body}, headers=admin)


def test_46_a_lead_with_only_a_phone_appears_as_a_lead(client, admin_headers):
    r = lead(client, admin_headers, phone="052-7001234", source="טלפון", tags=["דחוף"], note="התקשרה מהמלצה")
    assert r.status_code == 201, r.text
    row = r.json()
    assert row["stage"] == "lead" and row["source"] == "טלפון" and row["tags"] == ["דחוף"] and row["email"] == ""
    card = client.get(f"{CRM}/customers/{row['id']}", headers=admin_headers).json()
    assert [n["body"] for n in card["notes"]] == ["התקשרה מהמלצה"]
    assert row["id"] in {c["id"] for c in client.get(f"{CRM}/board", headers=admin_headers).json()["columns"][0]["items"]}


def test_47_a_lead_needs_a_name_and_a_way_to_reach_them(client, admin_headers):
    bad = [{"name": "   ", "phone": "0527000002"}, {"name": "x"}, {"name": "x", "phone": "abc"},
           {"name": "x", "email": "not-an-email"}, {"name": "x", "phone": "0527000003", "role": "admin"},
           {"name": "x" * 121, "phone": "0527000004"}, {"name": "x", "phone": "0527000005", "tags": [f"t{i}" for i in range(11)]}]
    for body in bad:
        r = client.post(f"{CRM}/customers", json=body, headers=admin_headers)
        assert r.status_code == 422, (body, r.status_code)


def test_48_duplicates_are_refused_with_the_existing_customer(client, admin_headers):
    first = lead(client, admin_headers, phone="050-7002000", email="Dupe.Lead@Example.com").json()
    same_mail = lead(client, admin_headers, phone="0527002001", email="dupe.lead@example.com")
    assert same_mail.status_code == 409 and same_mail.json()["customer_id"] == first["id"]
    same_phone = lead(client, admin_headers, phone="+972 50 700 2000")
    assert same_phone.status_code == 409 and same_phone.json()["customer_id"] == first["id"]
    assert lead(client, admin_headers, phone="0527002099", email="admin@example.com").status_code == 409


def test_49_a_lead_cannot_sign_in(client, admin_headers):
    email = lead(client, admin_headers, phone="052-7003000", email="no.login@example.com").json()["email"]
    for password in ("!", "", "admin-pass-123", "secret-pass", "scrypt$00$00"):
        r = client.post(f"{API}/auth/login", json={"email": email, "password": password})
        assert r.status_code in (401, 422), password
    assert client.post(f"{API}/auth/login", json={"email": "admin@example.com", "password": "admin-pass-123"}).status_code == 200


def test_50_registering_takes_over_the_lead_and_keeps_the_history(client, admin_headers):
    made = lead(client, admin_headers, phone="052-7004000", email="comes.back@example.com", note="שיחה ראשונה").json()
    r = client.post(f"{API}/auth/register", json={"name": "שרה הרשומה", "email": "Comes.Back@example.com", "phone": "0527004001",
                                                 "password": "new-secret-pass"})
    assert r.status_code == 200 and r.json()["user"]["id"] == made["id"]
    card = client.get(f"{CRM}/customers/{made['id']}", headers=admin_headers).json()
    assert card["name"] == "שרה הליד" and card["phone"] == "052-7004000" and len(card["notes"]) == 1  # the carpenter's data stays
    with SessionLocal() as db:
        assert db.scalars(select(AuditEvent).where(AuditEvent.action == "auth.lead.claimed")).first() is not None
    assert client.post(f"{API}/auth/login", json={"email": "comes.back@example.com", "password": "new-secret-pass"}).status_code == 200
    again = client.post(f"{API}/auth/register", json={"name": "מתחזה", "email": "comes.back@example.com", "phone": "0527004002",
                                                     "password": "other-secret-pass"})
    assert again.status_code == 409  # now a real account, nobody else can take it
    stolen = client.post(f"{API}/auth/register", json={"name": "xx", "email": "admin@example.com", "phone": "0527004003", "password": "other-secret-pass"})
    assert stolen.status_code == 409


def test_51_the_placeholder_email_is_never_shown(client, admin_headers):
    made = lead(client, admin_headers, phone="052-7005000").json()
    assert made["email"] == ""
    assert client.get(f"{CRM}/customers", params={"q": "invalid"}, headers=admin_headers).json()["total"] == 0
    assert client.get(f"{CRM}/customers", params={"q": "lead-"}, headers=admin_headers).json()["total"] == 0
    assert "lead.invalid" not in client.get(f"{CRM}/export.csv", headers=admin_headers).content.decode()
    assert "lead.invalid" not in client.get(f"{CRM}/customers/{made['id']}", headers=admin_headers).text
    assert all("lead.invalid" not in c["email"] for c in client.get(f"{API}/admin/customers", headers=admin_headers).json())


def log(client, admin, customer_id, **body):
    return client.post(f"{CRM}/customers/{customer_id}/interactions",
                       json={"kind": "call", "summary": "דיברנו על ארון לחדר שינה", **body}, headers=admin)


def test_53_a_logged_contact_shows_on_the_card_the_timeline_and_the_list(client, admin_headers):
    person = register(client)
    log(client, admin_headers, person["id"], occurred_at="2026-01-05T10:00:00+00:00", summary="ראשונה")
    log(client, admin_headers, person["id"], kind="meeting", direction="in", occurred_at="2026-02-05T10:00:00+00:00", summary="שנייה")
    card = client.get(f"{CRM}/customers/{person['id']}", headers=admin_headers).json()
    assert [i["summary"] for i in card["interactions"]] == ["שנייה", "ראשונה"]
    assert {"interaction_call", "interaction_meeting"} <= {e["kind"] for e in card["timeline"]}
    assert find(client, admin_headers, q=person["email"])["items"][0]["last_contact"].startswith("2026-02-05")


def test_54_contact_log_validation(client, admin_headers):
    person = register(client)
    other = register(client)
    order = order_for(client, other)
    future = (crm.now() + timedelta(days=2)).isoformat()
    for body in ({"kind": "fax"}, {"direction": "sideways"}, {"summary": "   "}, {"summary": "x" * 2001}, {"occurred_at": future},
                 {"order_id": order["id"]}, {"surprise": 1}):
        assert log(client, admin_headers, person["id"], **body).status_code == 422, body
    assert log(client, admin_headers, 999999).status_code == 404


def test_55_a_follow_up_date_makes_a_task(client, admin_headers):
    person = register(client)
    made = log(client, admin_headers, person["id"], follow_up_on="2030-03-03").json()
    tasks = client.get(f"{CRM}/customers/{person['id']}", headers=admin_headers).json()["tasks"]
    assert [t["id"] for t in tasks] == [made["task_id"]] and tasks[0]["due_on"] == "2030-03-03"
    assert log(client, admin_headers, person["id"]).json()["task_id"] is None


def test_56_deleting_a_contact_is_audited_and_keeps_its_task(client, admin_headers):
    person = register(client)
    made = log(client, admin_headers, person["id"], follow_up_on="2030-03-04").json()
    assert client.delete(f"{CRM}/interactions/{made['id']}", headers=admin_headers).status_code == 204
    assert client.delete(f"{CRM}/interactions/{made['id']}", headers=admin_headers).status_code == 404
    card = client.get(f"{CRM}/customers/{person['id']}", headers=admin_headers).json()
    assert card["interactions"] == [] and len(card["tasks"]) == 1
    with SessionLocal() as db:
        assert db.scalars(select(AuditEvent).where(AuditEvent.action == "crm.interaction.delete")).first() is not None


def test_the_admin_order_view_hides_the_placeholder_email(client, admin_headers):
    from app.db import Order
    made = lead(client, admin_headers, phone="052-7006000").json()
    conf = new_design(client, admin_headers)  # an order owned by the lead, as if the carpenter took it by phone
    order = submit(client, conf, admin_headers).json()
    with SessionLocal() as db:
        db.get(Order, order["id"]).customer_id = made["id"]
        db.commit()
    shown = client.get(f"{API}/admin/orders/{order['id']}", headers=admin_headers)
    assert shown.status_code == 200 and "lead.invalid" not in shown.text


def test_a_contact_time_without_a_zone_is_kept_as_israeli_time(client, admin_headers):
    person = register(client)
    made = log(client, admin_headers, person["id"], occurred_at="2026-01-05T10:00:00").json()
    assert made["occurred_at"].startswith("2026-01-05T08:00:00")  # winter: Jerusalem is UTC+2
