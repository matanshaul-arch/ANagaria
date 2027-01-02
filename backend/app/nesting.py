"""Deterministic guillotine sheet layout for the carpenter's cut-list estimates.

Coordinates and areas use integer millimetres. Rotation is opt-in because grain
direction is not stored in the design. Waste includes saw kerf and offcuts.
"""
from dataclasses import dataclass


@dataclass(frozen=True)
class Rect:
    x: int
    y: int
    w: int
    h: int

    @property
    def area(self):
        return self.w * self.h


def split(rect: Rect, w: int, h: int, kerf: int):
    """Cut a top-left piece. Choose the split leaving the largest reusable rectangle."""
    x, y, rw, rh = rect.x, rect.y, rect.w, rect.h

    def horizontal():
        ky, kx = min(kerf, rh - h), min(kerf, rw - w)
        free = [Rect(x, y + h + ky, rw, rh - h - ky),
                Rect(x + w + kx, y, rw - w - kx, h)]
        cuts = []
        if rh > h:
            cuts.append({"axis": "y", "at": y + h, "start": x, "length": rw, "kerf": ky})
        if rw > w:
            cuts.append({"axis": "x", "at": x + w, "start": y, "length": h, "kerf": kx})
        return free, cuts

    def vertical():
        kx, ky = min(kerf, rw - w), min(kerf, rh - h)
        free = [Rect(x + w + kx, y, rw - w - kx, rh),
                Rect(x, y + h + ky, w, rh - h - ky)]
        cuts = []
        if rw > w:
            cuts.append({"axis": "x", "at": x + w, "start": y, "length": rh, "kerf": kx})
        if rh > h:
            cuts.append({"axis": "y", "at": y + h, "start": x, "length": w, "kerf": ky})
        return free, cuts

    choices = [horizontal(), vertical()]
    free, cuts = max(choices, key=lambda choice: max(r.area for r in choice[0]))
    return [r for r in free if r.w > 0 and r.h > 0], cuts


def optimize(rows: list[dict], length: int = 2440, width: int = 1220,
             kerf: int = 3, allow_rotation: bool = False) -> dict:
    if min(length, width) <= 0 or kerf < 0:
        raise ValueError("מידות לוח או עובי להב אינם תקינים.")
    if sum(r["quantity"] for r in rows) > 5000:
        raise ValueError("רשימת החיתוך גדולה מדי לפריסה זו.")

    parts = []
    for row in rows:
        if min(row["length_mm"], row["width_mm"], row["thickness_mm"], row["quantity"]) <= 0:
            raise ValueError("רשימת החיתוך כוללת מידות או כמות לא תקינות.")
        for _ in range(row["quantity"]):
            parts.append({**row, "id": len(parts) + 1})
    parts.sort(key=lambda p: (-p["length_mm"] * p["width_mm"],
                              -max(p["length_mm"], p["width_mm"]), p["id"]))
    sheets, unplaced = [], []
    for part in parts:
        key = (part["material"], part["thickness_mm"])
        w, h = part["length_mm"], part["width_mm"]
        orientations = [(w, h, False)]
        if allow_rotation and w != h:
            orientations.append((h, w, True))
        if not any(a <= length and b <= width for a, b, _ in orientations):
            unplaced.append({k: part[k] for k in ("id", "part", "material", "thickness_mm", "length_mm", "width_mm")})
            continue

        def candidates():
            for si, sheet in enumerate(sheets):
                if sheet["key"] != key:
                    continue
                for ri, rect in enumerate(sheet["free"]):
                    for a, b, rotated in orientations:
                        if a <= rect.w and b <= rect.h:
                            yield (rect.area - a * b, min(rect.w - a, rect.h - b), si, ri, rotated, a, b)

        best = min(candidates(), default=None)
        if best is None:
            sheets.append({"key": key, "free": [Rect(0, 0, length, width)], "parts": [], "cuts": []})
            best = min(candidates())
        _, _, si, ri, rotated, a, b = best
        sheet = sheets[si]
        rect = sheet["free"].pop(ri)
        free, cuts = split(rect, a, b, kerf)
        sheet["free"].extend(free)
        sheet["cuts"].extend(cuts)
        sheet["parts"].append({"id": part["id"], "part": part["part"], "x": rect.x, "y": rect.y,
                               "length_mm": a, "width_mm": b, "rotated": rotated,
                               "original_length_mm": w, "original_width_mm": h})

    result = []
    for i, sheet in enumerate(sheets, 1):
        used = sum(p["length_mm"] * p["width_mm"] for p in sheet["parts"])
        kerf_area = sum(c["length"] * c["kerf"] for c in sheet["cuts"])
        free_area = sum(r.area for r in sheet["free"])
        result.append({"number": i, "material": sheet["key"][0], "thickness_mm": sheet["key"][1],
                       "parts": sheet["parts"], "cuts": sheet["cuts"], "used_area_mm2": used,
                       "kerf_area_mm2": kerf_area, "offcut_area_mm2": free_area,
                       "waste_percent": round(100 * (length * width - used) / (length * width), 2)})
    total_area = len(result) * length * width
    used_area = sum(s["used_area_mm2"] for s in result)
    return {"sheets": result, "unplaced": unplaced, "complete": not unplaced,
            "sheet_length_mm": length, "sheet_width_mm": width, "kerf_mm": kerf,
            "allow_rotation": allow_rotation, "sheet_count": len(result), "used_area_mm2": used_area,
            "waste_percent": round(100 * (total_area - used_area) / total_area, 2) if total_area else 0}
