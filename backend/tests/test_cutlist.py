from app import cutlist, domain, pricing
from app.rules import DEFAULT_CONSTRAINTS
from .test_flow import API, new_design, submit


def test_panel_quantities_and_area():
    cfg = domain.Config(category="wardrobe", height=2400, depth=600, material="oak", doors="hinged",
                        walls=(domain.Wall(width=1800, cells=(domain.Cell(kind="shelves", shelves=2),
                                                              domain.Cell(kind="hang", shelves=1))),))
    result = cutlist.calculate(cfg, DEFAULT_CONSTRAINTS)
    quantities = {}
    for row in result["rows"]:
        quantities[row["part"]] = quantities.get(row["part"], 0) + row["quantity"]
        assert row["area_mm2"] == row["length_mm"] * row["width_mm"] * row["quantity"]
        assert min(row["length_mm"], row["width_mm"], row["thickness_mm"]) > 0
    assert quantities == {"side": 2, "top_bottom": 2, "back": 1, "partition": 1, "shelf": 3, "door": 2}
    assert result["total_area_mm2"] == sum(r["area_mm2"] for r in result["rows"])
    assert result["pricing_front_area_mm2"] == 1800 * 2400 == pricing.front_area_mm2(cfg)
    assert result["difference_mm2"] == result["total_area_mm2"] - pricing.front_area_mm2(cfg)
    assert not result["areas_match"]  # Existing quotes use front area.


def test_walkin_and_sliding_doors():
    cfg = domain.new_config("walkin", DEFAULT_CONSTRAINTS, "oak")
    cfg = cfg.model_copy(update={"doors": "sliding"})
    result = cutlist.calculate(cfg, DEFAULT_CONSTRAINTS)
    assert sum(r["quantity"] for r in result["rows"] if r["part"] == "back") == len(cfg.walls)
    assert sum(r["quantity"] for r in result["rows"] if r["part"] == "door") == sum(
        domain.door_count(w, cfg.doors, DEFAULT_CONSTRAINTS) for w in cfg.walls)
    assert result["pricing_front_area_mm2"] == sum(w.width for w in cfg.walls) * cfg.height


def test_cut_list_requires_admin_and_approved_version(client, customer, admin_headers):
    conf = new_design(client, customer)
    order = submit(client, conf, customer).json()
    url = f"{API}/admin/orders/{order['id']}/cut-list"
    assert client.get(url, headers=customer).status_code == 403
    assert client.get(url, headers=admin_headers).status_code == 409
    approved = client.post(f"{API}/admin/orders/{order['id']}/review", json={}, headers=admin_headers)
    assert approved.status_code == 200
    response = client.get(url, headers=admin_headers)
    assert response.status_code == 200
    data = response.json()
    assert data["version"] == approved.json()["current"]["version"]
    assert data["rows"] and data["pricing_mode"] == "custom"
