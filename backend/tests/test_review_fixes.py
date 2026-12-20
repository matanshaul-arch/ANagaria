"""Regressions found by the code review: agent arguments, double submit, expired login, undo."""
import pytest
from fastapi import HTTPException

from app import workflow
from app.db import Configuration, SessionLocal, User

from .conftest import auth
from .test_agent import run, text, tool_use

API = "/api/v1"


def draft(client, headers=None):
    conf = client.post(f"{API}/configurations", json={"category": "wardrobe"}, headers=headers or {}).json()
    return conf, headers or {"X-Guest-Token": conf["guest_token"]}


def change(client, conf_id, headers, version, op, args):
    return client.patch(f"{API}/configurations/{conf_id}", headers=headers,
                        json={"expected_version": version, "op": op, "args": args})


def test_agent_comparison_uses_centimetres_and_one_based_cells(client, monkeypatch):
    conf, _ = draft(client)
    alternatives = [{"label": "רחב", "op": "set_dimensions", "args": {"width_cm": 200}},
                    {"label": "מגירות", "op": "update_cell", "args": {"cell": 1, "drawers": 4}}]
    response, _ = run(client, monkeypatch, [
        ("tool_use", [tool_use("compare_designs", {"alternatives": alternatives})]),
        ("end_turn", [text("בחרו.")]),
    ], conf)
    wide, drawers = response.json()["comparison"]["options"]
    assert wide["data"]["walls"][0]["width"] == 2000
    assert drawers["data"]["walls"][0]["cells"][0]["drawers"] == 4
    assert drawers["args"] == {"drawers": 4, "cell": 0, "wall": 0}


def test_cut_off_tool_call_is_not_kept_in_the_conversation(client, monkeypatch):
    conf, _ = draft(client)
    first, _ = run(client, monkeypatch, [("max_tokens", [tool_use("get_options", {})])], conf)
    assert first.status_code == 200
    fake_script = [("end_turn", [text("כן.")])]
    from .test_agent import FakeClient
    from app import agent
    fake = FakeClient(fake_script)
    monkeypatch.setattr(agent, "_client", fake)
    client.post(f"{API}/agent/chat", headers={"X-Guest-Token": conf["guest_token"]},
                json={"config_id": conf["id"], "message": "עוד", "conversation_id": first.json()["conversation_id"]})
    sent = [block["type"] for m in fake.calls[0]["messages"] for block in m["content"]]
    assert "tool_use" not in sent


def test_two_submissions_at_once_create_one_order(client, customer):
    conf, _ = draft(client, customer)
    user_id = client.get(f"{API}/auth/me", headers=customer).json()["id"]
    with SessionLocal() as first, SessionLocal() as second:
        # Both requests loaded the design before either of them submitted it.
        a, b = first.get(Configuration, conf["id"]), second.get(Configuration, conf["id"])
        workflow.submit(first, first.get(User, user_id), a)
        with pytest.raises(HTTPException) as refused:
            workflow.submit(second, second.get(User, user_id), b)
    assert refused.value.status_code == 409
    assert len(client.get(f"{API}/orders", headers=customer).json()) == 1


def test_expired_login_is_401_and_odd_credentials_are_not_500(client, customer):
    conf, _ = draft(client, customer)
    path = f"{API}/configurations/{conf['id']}"
    assert client.get(path, headers=auth("1.1.stale")).status_code == 401
    assert client.get(path, headers={"Authorization": "Bearer 1.1.\xe9".encode("latin-1")}).status_code == 401
    assert client.get(path, headers={"X-Guest-Token": "\xe9".encode("latin-1")}).status_code == 404
    guest_conf, _ = draft(client)
    assert client.get(f"{API}/configurations/{guest_conf['id']}",
                      headers={"X-Guest-Token": "\xe9".encode("latin-1")}).status_code == 404
    assert client.post(f"{API}/payments/webhook", content=b"{}",
                       headers={"X-Signature": "\xe9".encode("latin-1")}).status_code == 401


def test_undo_restores_an_earlier_version_of_this_design_only(client):
    conf, headers = draft(client)
    changed = change(client, conf["id"], headers, 1, "set_appearance", {"material": "walnut"}).json()
    # A document supplied by the caller is ignored: only the stored version counts.
    undone = change(client, conf["id"], headers, 2, "restore", {"version": 1, "data": changed["data"]}).json()
    assert undone["version"] == 3 and undone["data"] == conf["data"]
    redone = change(client, conf["id"], headers, 3, "restore", {"version": 2}).json()
    assert redone["data"] == changed["data"]
    for bad in ({"version": 99}, {"version": "1"}, {"data": conf["data"]}):
        assert change(client, conf["id"], headers, 4, "restore", bad).status_code == 422


def test_zero_is_not_a_fixed_price(client, admin_headers):
    model = client.get(f"{API}/catalog/models").json()[0]
    assert client.patch(f"{API}/admin/catalog/models/{model['id']}", headers=admin_headers,
                        json={"fixed_price": 0}).status_code == 422
