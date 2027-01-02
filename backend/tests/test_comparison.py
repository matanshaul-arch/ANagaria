from sqlalchemy import func, select

from app.db import ConfigurationVersion, SessionLocal

API = "/api/v1"
OPTIONS = [
    {"label": "דלתות הזזה", "op": "set_appearance", "args": {"doors": "sliding"}},
    {"label": "ללא דלתות", "op": "set_appearance", "args": {"doors": "none"}},
]


def draft(client):
    conf = client.post(f"{API}/configurations", json={"category": "wardrobe"}).json()
    return conf, {"X-Guest-Token": conf["guest_token"]}


def test_preview_does_not_write_and_choice_uses_normal_change(client):
    conf, headers = draft(client)
    path = f"{API}/configurations/{conf['id']}"
    result = client.post(path + "/compare", json={"alternatives": OPTIONS}, headers=headers)
    assert result.status_code == 200
    preview = result.json()
    assert [o["data"]["doors"] for o in preview["options"]] == ["sliding", "none"]
    assert all(o["quote"]["available"] for o in preview["options"])
    assert client.get(path, headers=headers).json()["version"] == 1
    with SessionLocal() as db:
        count = db.scalar(select(func.count()).select_from(ConfigurationVersion)
                          .where(ConfigurationVersion.config_id == conf["id"]))
        assert count == 1
    choice = preview["options"][0]
    saved = client.patch(path, headers=headers, json={
        "expected_version": preview["version"], "expected_total": choice["quote"]["total"],
        "op": choice["op"], "args": choice["args"],
    })
    assert saved.status_code == 200
    assert saved.json()["data"]["doors"] == "sliding"
    assert saved.json()["version"] == 2
    assert client.patch(path, headers=headers, json={
        "expected_version": 1, "op": choice["op"], "args": choice["args"],
    }).status_code == 409


def test_compare_requires_access_and_rejects_invalid_changes(client):
    conf, headers = draft(client)
    path = f"{API}/configurations/{conf['id']}/compare"
    assert client.post(path, json={"alternatives": OPTIONS}).status_code == 404
    invalid = [OPTIONS[0], {"label": "חומר", "op": "set_appearance", "args": {"material": "unknown"}}]
    assert client.post(path, headers=headers, json={"alternatives": invalid}).status_code == 422
    assert client.get(f"{API}/configurations/{conf['id']}", headers=headers).json()["version"] == 1


def test_stale_price_is_rejected(client):
    conf, headers = draft(client)
    response = client.patch(f"{API}/configurations/{conf['id']}", headers=headers, json={
        "expected_version": 1, "expected_total": 1,
        "op": "set_appearance", "args": {"doors": "sliding"},
    })
    assert response.status_code == 409


def test_agent_returns_preview_without_mutation(client, monkeypatch):
    from tests.test_agent import run, tool_use, text
    conf, _ = draft(client)
    response, _ = run(client, monkeypatch, [
        ("tool_use", [tool_use("compare_designs", {"alternatives": OPTIONS})]),
        ("end_turn", [text("החלופות מוכנות לבחירה.")]),
    ], conf, "הראי דלתות הזזה ובלי דלתות")
    body = response.json()
    assert response.status_code == 200
    assert body["changed"] is False and body["config"]["version"] == 1
    assert len(body["comparison"]["options"]) == 2


def compare_by_agent(client, monkeypatch, alternatives, last=("end_turn", "בחרו.")):
    from tests.test_agent import run, tool_use, text
    conf, _ = draft(client)
    response, fake = run(client, monkeypatch, [
        ("tool_use", [tool_use("compare_designs", {"alternatives": alternatives})]), (last[0], [text(last[1])])], conf)
    return conf["data"], response.json(), fake.calls[1]["messages"][-1]["content"][0]


def test_agent_compares_cells_as_the_customer_counts_them(client, monkeypatch):
    before, body, _ = compare_by_agent(client, monkeypatch, [
        {"label": "תא 1", "op": "update_cell", "args": {"cell": 1, "kind": "shelves", "shelves": 5}},
        {"label": "תא 3", "op": "update_cell", "args": {"cell": 3, "kind": "shelves", "shelves": 5}}])
    old = before["walls"][0]["cells"]
    changed = [[i for i, c in enumerate(o["data"]["walls"][0]["cells"]) if c != old[i]] for o in body["comparison"]["options"]]
    assert changed == [[0], [2]]


def test_agent_compares_dimensions_in_centimetres(client, monkeypatch):
    _, body, _ = compare_by_agent(client, monkeypatch, [
        {"label": "200", "op": "set_dimensions", "args": {"width_cm": 200}},
        {"label": "300", "op": "set_dimensions", "args": {"width_cm": 300}}])
    assert [o["data"]["walls"][0]["width"] for o in body["comparison"]["options"]] == [2000, 3000]


def test_agent_comparison_without_a_difference_or_a_cell_is_an_error(client, monkeypatch):
    for args in ({"width": 200}, {"width": 300}), ({"kind": "hang"}, {"kind": "drawers"}):
        op = "set_dimensions" if "width" in args[0] else "update_cell"
        _, body, result = compare_by_agent(client, monkeypatch, [{"label": str(i), "op": op, "args": a} for i, a in enumerate(args)])
        assert body["comparison"] is None and result["is_error"]


def test_refusal_after_comparing_shows_no_comparison(client, monkeypatch):
    _, body, _ = compare_by_agent(client, monkeypatch, OPTIONS, ("refusal", ""))
    assert body["comparison"] is None


def test_agent_cannot_change_the_design_after_comparing(client, monkeypatch):
    from tests.test_agent import run, tool_use, text
    conf, _ = draft(client)
    response, fake = run(client, monkeypatch, [
        ("tool_use", [tool_use("compare_designs", {"alternatives": OPTIONS}), tool_use("set_appearance", {"doors": "none"}, "t2")]),
        ("end_turn", [text("בחרו.")])], conf)
    assert response.json()["config"]["version"] == 1 and response.json()["comparison"]
    assert [r["is_error"] for r in fake.calls[1]["messages"][-1]["content"]] == [False, True]


def test_locked_design_cannot_be_compared(client):
    from app.db import Configuration
    conf, headers = draft(client)
    with SessionLocal() as db:
        db.get(Configuration, conf["id"]).locked = True
        db.commit()
    assert client.post(f"{API}/configurations/{conf['id']}/compare", json={"alternatives": OPTIONS}, headers=headers).status_code == 409
