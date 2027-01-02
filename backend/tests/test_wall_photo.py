"""Wall analysis uses a vision block and never mutates the configuration."""
import base64
import json
from types import SimpleNamespace as NS

from app import agent


def reply(result, stop_reason="end_turn"):
    return NS(stop_reason=stop_reason, content=[NS(type="thinking"), NS(type="text", text=json.dumps(result))])


def test_wall_photo_returns_tentative_estimates_without_mutation(client, monkeypatch):
    conf = client.post("/api/v1/configurations", json={"category": "wardrobe"}).json()
    calls = []

    def create(**kwargs):
        calls.append(kwargs)
        return reply({"width_cm": 240, "height_cm": 250, "depth_cm": 60,
                      "material": "walnut", "reason": "עץ כהה מתאים למראה החדר."})

    monkeypatch.setattr(agent, "_client", NS(beta=NS(messages=NS(create=create))))
    image = base64.b64encode(b"\xff\xd8\xfftest\xff\xd9").decode()
    headers = {"X-Guest-Token": conf["guest_token"]}
    response = client.post("/api/v1/agent/wall-photo", json={"config_id": conf["id"], "image": image}, headers=headers)
    assert response.status_code == 200
    result = response.json()
    assert result["estimate"] == {"width_cm": 240, "height_cm": 250, "depth_cm": 60}
    assert "הערכה" in result["notice"]
    assert "tool_choice" not in calls[0] and calls[0]["output_config"]["format"]["type"] == "json_schema"
    block = calls[0]["messages"][0]["content"][0]
    assert block["type"] == "image" and block["source"]["data"] == image
    current = client.get(f"/api/v1/configurations/{conf['id']}", headers=headers).json()
    assert current["version"] == conf["version"] and current["data"] == conf["data"]


def test_invalid_image_and_unauthorized_access_are_rejected(client, monkeypatch):
    conf = client.post("/api/v1/configurations", json={"category": "wardrobe"}).json()
    body = {"config_id": conf["id"], "image": "not-base64"}
    assert client.post("/api/v1/agent/wall-photo", json=body).status_code in (401, 403, 404)
    r = client.post("/api/v1/agent/wall-photo", json=body, headers={"X-Guest-Token": conf["guest_token"]})
    assert r.status_code == 422


def test_wall_photo_demo_does_not_call_claude(client, monkeypatch):
    conf = client.post("/api/v1/configurations", json={"category": "wardrobe"}).json()
    monkeypatch.setattr(agent.settings, "WALL_PHOTO_DEMO", True)
    monkeypatch.setattr(agent, "client", lambda: (_ for _ in ()).throw(AssertionError("unexpected API call")))
    image = base64.b64encode(b"\xff\xd8\xfftest\xff\xd9").decode()
    response = client.post("/api/v1/agent/wall-photo", json={"config_id": conf["id"], "image": image},
                           headers={"X-Guest-Token": conf["guest_token"]})
    assert response.status_code == 200
    assert response.json()["demo"] is True
    assert response.json()["estimate"]["width_cm"] == 240


def test_a_refusal_is_not_presented_as_an_estimate(client, monkeypatch):
    conf = client.post("/api/v1/configurations", json={"category": "wardrobe"}).json()
    monkeypatch.setattr(agent, "_client", NS(beta=NS(messages=NS(create=lambda **_: reply({}, "refusal")))))
    image = base64.b64encode(b"\xff\xd8\xfftest\xff\xd9").decode()
    response = client.post("/api/v1/agent/wall-photo", json={"config_id": conf["id"], "image": image},
                           headers={"X-Guest-Token": conf["guest_token"]})
    assert response.status_code == 502
