from app.nesting import optimize
from .test_flow import API, new_design


def row(length, width, quantity=1, material="oak", thickness=18):
    return dict(part="shelf", material=material, thickness_mm=thickness,
                length_mm=length, width_mm=width, quantity=quantity)


def check_geometry(result):
    length, width = result["sheet_length_mm"], result["sheet_width_mm"]
    for sheet in result["sheets"]:
        assert sheet["used_area_mm2"] + sheet["kerf_area_mm2"] + sheet["offcut_area_mm2"] == length * width
        parts = sheet["parts"]
        for i, a in enumerate(parts):
            assert 0 <= a["x"] <= length - a["length_mm"]
            assert 0 <= a["y"] <= width - a["width_mm"]
            for b in parts[i + 1:]:
                assert (a["x"] + a["length_mm"] <= b["x"] or b["x"] + b["length_mm"] <= a["x"]
                        or a["y"] + a["width_mm"] <= b["y"] or b["y"] + b["width_mm"] <= a["y"])


def test_kerf_and_exact_fill():
    result = optimize([row(49, 50, 2)], 100, 50, 2)
    assert result["sheet_count"] == 1 and result["complete"]
    assert result["sheets"][0]["kerf_area_mm2"] == 100
    check_geometry(result)
    assert optimize([row(49, 50, 2)], 100, 50, 3)["sheet_count"] == 2
    exact = optimize([row(100, 50)], 100, 50, 3)
    assert exact["waste_percent"] == 0 and not exact["sheets"][0]["cuts"]
    check_geometry(exact)


def test_rotation_grouping_and_oversize():
    assert not optimize([row(60, 90)], 100, 70)["complete"]
    assert optimize([row(60, 90)], 100, 70, allow_rotation=True)["sheets"][0]["parts"][0]["rotated"]
    result = optimize([row(30, 20, 4), row(30, 20, material="walnut"),
                       row(30, 20, thickness=12), row(101, 20)], 100, 70)
    assert len(result["unplaced"]) == 1
    assert {(s["material"], s["thickness_mm"]) for s in result["sheets"]} == {
        ("oak", 18), ("walnut", 18), ("oak", 12)}
    check_geometry(result)


def test_deterministic_and_area_conservation():
    rows = [row(83, 45, 3), row(28, 37, 8), row(17, 26, 5)]
    result = optimize(rows, 120, 90, 3, True)
    assert result == optimize(rows, 120, 90, 3, True)
    assert sum(len(s["parts"]) for s in result["sheets"]) == 16
    check_geometry(result)


def test_nesting_requires_approved_admin_order(client, customer, admin_headers):
    conf = new_design(client, customer)
    order = client.post(f"{API}/configurations/{conf['id']}/submit", json={"expected_version": conf["version"]}, headers=customer).json()
    url = f"{API}/admin/orders/{order['id']}/nesting"
    assert client.get(url, headers=customer).status_code == 403
    assert client.get(url, headers=admin_headers).status_code == 409
    assert client.post(f"{API}/admin/orders/{order['id']}/review", json={}, headers=admin_headers).status_code == 200
    response = client.get(url, headers=admin_headers)
    assert response.status_code == 200
    assert response.json()["sheets"]
    check_geometry(response.json())
    assert client.get(url + "?kerf=-1", headers=admin_headers).status_code == 422
