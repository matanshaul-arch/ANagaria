import json

from app import workflow

API = "/api/v1"


def new_design(client, headers=None, **body):
    r = client.post(f"{API}/configurations", json=body or {"category": "wardrobe"}, headers=headers or {})
    assert r.status_code == 200, r.text
    return r.json()


def change(client, conf, op, args, headers):
    return client.patch(f"{API}/configurations/{conf['id']}", json={"expected_version": conf["version"], "op": op, "args": args},
                        headers=headers)


def submit(client, conf, headers):
    """Submit what is on screen now, as the designer does."""
    seen = client.get(f"{API}/configurations/{conf['id']}", headers=headers).json()
    return client.post(f"{API}/configurations/{conf['id']}/submit", headers=headers,
                       json={"expected_version": seen["version"], "expected_total": seen["quote"].get("total")})


def test_catalog_and_options(client):
    models = client.get(f"{API}/catalog/models").json()
    assert models and all(m["price"]["available"] for m in models if m["fixed_price"])
    opts = client.get(f"{API}/catalog/options").json()
    assert {m["code"] for m in opts["materials"]} >= {"oak", "walnut"}


def test_catalog_model_keeps_fixed_price_until_modified(client):
    model = next(m for m in client.get(f"{API}/catalog/models").json() if m["fixed_price"])
    conf = new_design(client, model_id=model["id"])
    assert conf["quote"]["mode"] == "fixed" and conf["quote"]["total"] == model["fixed_price"]
    g = {"X-Guest-Token": conf["guest_token"]}
    changed = change(client, conf, "set_appearance", {"material": "walnut"}, g).json()
    assert changed["quote"]["mode"] == "custom"


def test_guest_access_and_stale_writes(client):
    conf = new_design(client)
    g = {"X-Guest-Token": conf["guest_token"]}
    assert client.get(f"{API}/configurations/{conf['id']}").status_code == 404
    assert client.get(f"{API}/configurations/{conf['id']}", headers={"X-Guest-Token": "nope"}).status_code == 404
    assert change(client, conf, "set_dimensions", {"height": 2500}, g).status_code == 200
    stale = change(client, conf, "set_dimensions", {"height": 2600}, g)  # still version 1
    assert stale.status_code == 409 and stale.json()["version"] == 2


def test_save_and_submit_require_registration(client, customer):
    conf = new_design(client)
    assert client.post(f"{API}/configurations/{conf['id']}/save").status_code == 401
    assert client.post(f"{API}/configurations/{conf['id']}/submit").status_code == 401


def test_other_customer_cannot_read(client, customer):
    conf = new_design(client, customer)
    other = client.post(f"{API}/auth/register", json={"name": "אחר", "email": "other@example.com", "phone": "0500000000",
                                                      "password": "secret-pass"}).json()["token"]
    assert client.get(f"{API}/configurations/{conf['id']}", headers={"Authorization": f"Bearer {other}"}).status_code == 404


def test_invalid_design_cannot_be_submitted(client, customer):
    conf = new_design(client, customer)
    bad = change(client, conf, "set_dimensions", {"depth": 400}, customer).json()
    assert any(i["code"] == "rail_depth" for i in bad["issues"])
    r = submit(client, conf, customer)
    assert r.status_code == 422 and r.json()["code"] == "invalid_design"


def test_customer_cannot_use_admin(client, customer):
    assert client.get(f"{API}/admin/orders", headers=customer).status_code == 403


def pay(client, order, outcome="succeeded", amount=None, ref=None):
    ref = ref or order["payment"]["url"].rsplit("/", 1)[1]
    body = json.dumps({"id": f"evt-{ref}-{outcome}-{amount}", "type": f"payment.{outcome}", "ref": ref,
                       "amount": amount if amount is not None else order["payment"]["amount"], "currency": "ILS"}).encode()
    return client.post(f"{API}/payments/webhook", content=body, headers={"X-Signature": workflow.sign(body)})


def test_approve_then_pay(client, customer, admin_headers):
    conf = new_design(client, customer)
    order = submit(client, conf, customer).json()
    assert order["status"] == "SUBMITTED" and order["payment"] is None
    assert client.post(f"{API}/orders/{order['id']}/payment-link", headers=customer).status_code == 409
    assert change(client, conf, "set_dimensions", {"height": 2500}, customer).status_code == 409  # locked

    order = client.post(f"{API}/admin/orders/{order['id']}/review", json={"notes": "מאושר"}, headers=admin_headers).json()
    assert order["status"] == "PAYMENT_PENDING" and order["payment"]["amount"] == order["current"]["quote"]["total"]

    body = b'{"id":"x","type":"payment.succeeded","ref":"r","amount":1,"currency":"ILS"}'
    assert client.post(f"{API}/payments/webhook", content=body, headers={"X-Signature": "forged"}).status_code == 401
    assert pay(client, order, amount=1).json()["result"] == "mismatch"
    assert pay(client, order).json()["result"] == "paid"
    assert pay(client, order).json()["result"] == "duplicate"
    assert client.get(f"{API}/orders/{order['id']}", headers=customer).json()["status"] == "PAID"


def test_revision_invalidates_old_link_and_needs_acceptance(client, customer, admin_headers):
    conf = new_design(client, customer)
    order = submit(client, conf, customer).json()
    order = client.post(f"{API}/admin/orders/{order['id']}/review", json={}, headers=admin_headers).json()
    old_ref = order["payment"]["url"].rsplit("/", 1)[1]

    current = client.get(f"{API}/configurations/{conf['id']}", headers=admin_headers).json()
    assert change(client, current, "set_appearance", {"material": "walnut"}, admin_headers).status_code == 200
    order = client.post(f"{API}/admin/orders/{order['id']}/revision", json={"notes": "אגוז עמיד יותר"},
                        headers=admin_headers).json()
    assert order["status"] == "REVISION_PENDING_CUSTOMER" and order["current"]["version"] == 2
    assert order["current"]["quote"]["total"] != order["submitted"]["quote"]["total"]
    assert pay(client, order, ref=old_ref, amount=order["submitted"]["quote"]["total"]).json()["result"] == "ignored_superseded"

    stale = client.post(f"{API}/orders/{order['id']}/accept", json={"version": 1, "quote_id": order["submitted"]["quote"]["id"]},
                        headers=customer)
    assert stale.status_code == 409
    order = client.post(f"{API}/orders/{order['id']}/accept",
                        json={"version": 2, "quote_id": order["current"]["quote"]["id"]}, headers=customer).json()
    assert order["status"] == "PAYMENT_PENDING" and order["payment"]["version"] == 2
    assert pay(client, order).json()["result"] == "paid"


def test_rule_change_does_not_alter_stored_quote(client, customer, admin_headers):
    conf = new_design(client, customer)
    order = submit(client, conf, customer).json()
    rules = client.get(f"{API}/admin/rules/pricing", headers=admin_headers).json()
    r = client.put(f"{API}/admin/rules/pricing", json={**rules["data"], "body_per_m2": 9999}, headers=admin_headers)
    assert r.status_code == 200 and r.json()["version"] == rules["version"] + 1
    again = client.get(f"{API}/orders/{order['id']}", headers=customer).json()
    assert again["current"]["quote"] == order["current"]["quote"]
    client.put(f"{API}/admin/rules/pricing", json=rules["data"], headers=admin_headers)
    bad = client.put(f"{API}/admin/rules/constraints", json={"width": [10, 5]}, headers=admin_headers)
    assert bad.status_code == 422
