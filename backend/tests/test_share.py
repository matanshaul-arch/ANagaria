import time

from app.security import make_share_token

API = "/api/v1"


def test_guest_share_is_read_only_and_pinned_to_version(client):
    conf = client.post(API + "/configurations", json={"category": "wardrobe"}).json()
    path = API + "/configurations/" + conf["id"]
    guest = {"X-Guest-Token": conf["guest_token"]}
    assert client.post(path + "/share").status_code == 404
    share = client.post(path + "/share", headers=guest)
    assert share.status_code == 200
    token = share.json()["token"]
    read = lambda t: client.post(API + "/shared-designs/read", json={"token": t})
    before = read(token).json()
    assert before["version"] == 1 and "guest_token" not in before
    assert client.patch(path, headers={"X-Guest-Token": token}, json={
        "expected_version": 1, "op": "set_appearance", "args": {"doors": "sliding"},
    }).status_code == 404
    assert client.patch(path, headers={"Authorization": "Bearer " + token}, json={
        "expected_version": 1, "op": "set_appearance", "args": {"doors": "sliding"},
    }).status_code == 401
    assert client.patch(path, headers=guest, json={
        "expected_version": 1, "op": "set_appearance", "args": {"doors": "sliding"},
    }).status_code == 200
    after = read(token).json()
    assert after["version"] == 1 and after["data"] == before["data"]


def test_share_rejects_expired_tampered_and_other_credentials(client):
    conf = client.post(API + "/configurations", json={}).json()
    path = API + "/configurations/" + conf["id"]
    share = client.post(path + "/share", headers={"X-Guest-Token": conf["guest_token"]}).json()["token"]
    expired = make_share_token(conf["id"], 1, int(time.time()) - 1)
    for token in [expired, share + "x", conf["guest_token"], "שלום"]:
        assert client.post(API + "/shared-designs/read", json={"token": token}).status_code == 404


def test_only_owner_can_share_registered_design(client, customer, admin_headers):
    conf = client.post(API + "/configurations", json={}, headers=customer).json()
    path = API + "/configurations/" + conf["id"] + "/share"
    assert client.post(path, headers=customer).status_code == 200
    assert client.post(path, headers=admin_headers).status_code == 404
    assert client.post(path).status_code == 404
