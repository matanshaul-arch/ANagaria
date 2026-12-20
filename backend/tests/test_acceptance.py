"""Scenarios taken from the PRD (section 16 and FR table), not from the implementation. See docs/E2E-SCENARIOS.md."""
import re

import pytest
from fastapi import HTTPException
from sqlalchemy import select

from app import workflow
from app.db import Order, SessionLocal, User
from app.main import app

from .test_flow import API, change, new_design, pay, submit


def test_failed_payment_keeps_order_unpaid_and_allows_retry(client, customer, admin_headers):
    """PRD 4.3: payment failure keeps the order unpaid and allows a safe retry."""
    conf = new_design(client, customer)
    order = submit(client, conf, customer).json()
    order = client.post(f"{API}/admin/orders/{order['id']}/review", json={}, headers=admin_headers).json()
    assert pay(client, order, outcome="failed").json()["result"] == "failed"
    assert client.get(f"{API}/orders/{order['id']}", headers=customer).json()["status"] == "PAYMENT_PENDING"
    retry = client.post(f"{API}/orders/{order['id']}/payment-link", headers=customer)
    assert retry.status_code == 200 and retry.json()["url"] != order["payment"]["url"]
    again = client.get(f"{API}/orders/{order['id']}", headers=customer).json()
    assert pay(client, again).json()["result"] == "paid"


def test_every_admin_route_rejects_guest_and_customer(client, customer):
    """PRD 14: admin functions require server-enforced role checks."""
    routes = [(method, re.sub(r"\{[^}]+\}", "1", path))
              for path, ops in app.openapi()["paths"].items() if path.startswith(f"{API}/admin")
              for method in ops]
    assert len(routes) > 8
    for method, path in routes:
        assert client.request(method, path, json={}).status_code in (401, 403), (method, path)
        assert client.request(method, path, json={}, headers=customer).status_code == 403, (method, path)


def test_dimension_boundaries_block_submission(client, customer):
    """PRD 16 geometry and 4.3: min and max are valid; 1 mm beyond is a marked invalid draft that cannot be submitted."""
    limits = client.get(f"{API}/catalog/options").json()["constraints"]
    for key in ("width", "height", "depth"):
        low, high = limits[key]
        for value, valid in ((low, True), (high, True), (low - 1, False), (high + 1, False)):
            conf = new_design(client, customer)
            conf = change(client, conf, "set_dimensions", {key: value}, customer).json()
            out_of_range = [i for i in conf["issues"] if i["code"].startswith(key)]
            assert bool(out_of_range) != valid, (key, value, conf["issues"])
            if not valid:
                r = submit(client, conf, customer)
                assert r.status_code == 422 and r.json()["code"] == "invalid_design", (key, value)


def test_submit_is_rejected_when_the_price_on_screen_is_outdated(client, customer, admin_headers):
    """PRD 9: an acceptance refers to the exact version and quote the customer saw."""
    conf = new_design(client, customer)
    rules = client.get(f"{API}/admin/rules/pricing", headers=admin_headers).json()["data"]
    client.put(f"{API}/admin/rules/pricing", json={**rules, "body_per_m2": rules["body_per_m2"] * 2}, headers=admin_headers)
    try:
        r = client.post(f"{API}/configurations/{conf['id']}/submit", headers=customer,
                        json={"expected_version": conf["version"], "expected_total": conf["quote"]["total"]})
        assert r.status_code == 409 and r.json()["code"] == "price_changed"
        assert submit(client, conf, customer).status_code == 200
    finally:
        client.put(f"{API}/admin/rules/pricing", json=rules, headers=admin_headers)


def test_revise_after_payment_from_a_stale_read_is_refused(client, customer, admin_headers):
    """PRD 9: a paid order cannot be moved back by a request that started before the payment."""
    conf = new_design(client, customer)
    order = submit(client, conf, customer).json()
    order = client.post(f"{API}/admin/orders/{order['id']}/review", json={}, headers=admin_headers).json()
    current = client.get(f"{API}/configurations/{conf['id']}", headers=admin_headers).json()
    assert change(client, current, "set_appearance", {"material": "walnut"}, admin_headers).status_code == 200
    with SessionLocal() as db:
        stale = db.get(Order, order["id"])
        admin = db.scalars(select(User).where(User.role == "admin")).first()
        assert stale.status == workflow.PAYMENT_PENDING and admin
        assert pay(client, order).json()["result"] == "paid"
        with pytest.raises(HTTPException):
            workflow.revise(db, admin, stale, "late")
    assert client.get(f"{API}/orders/{order['id']}", headers=customer).json()["status"] == "PAID"


def test_approve_refuses_unpublished_edits(client, customer, admin_headers):
    conf = new_design(client, customer)
    order = submit(client, conf, customer).json()
    current = client.get(f"{API}/configurations/{conf['id']}", headers=admin_headers).json()
    assert change(client, current, "set_appearance", {"material": "walnut"}, admin_headers).status_code == 200
    r = client.post(f"{API}/admin/orders/{order['id']}/review", json={}, headers=admin_headers)
    assert r.status_code == 409 and r.json()["code"] == "unpublished_changes"


def test_admin_save_does_not_take_over_a_guest_draft(client, admin_headers):
    """PRD 14: a guest keeps access to their own draft."""
    conf = new_design(client)
    assert client.post(f"{API}/configurations/{conf['id']}/save", headers=admin_headers).status_code == 200
    guest = {"X-Guest-Token": conf["guest_token"]}
    assert client.get(f"{API}/configurations/{conf['id']}", headers=guest).status_code == 200
