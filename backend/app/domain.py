"""Parametric wardrobe configuration: schema, the only mutation operations, and basic validation.

All lengths are integer millimetres. Manual edits, the text/voice agent and the carpenter all change a
configuration through apply_op(), so they share one state and one rule set (FR-09).
"""
from math import ceil
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, ValidationError

CellKind = Literal["hang", "shelves", "drawers", "combo"]
RAIL_KINDS = {"hang", "combo"}
TEMPLATES = ("mixed", "hang", "shelves", "drawers")
DOORS = ("hinged", "sliding", "none")
HANDLES = ("bar", "knob", "push")


class OpError(ValueError):
    """A requested change is not structurally possible (bad arguments, unknown option)."""


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)


class Cell(Strict):
    kind: CellKind
    shelves: int = Field(default=0, ge=0, le=20)
    drawers: int = Field(default=0, ge=0, le=20)


class Wall(Strict):
    width: int = Field(ge=100, le=20000)
    cells: tuple[Cell, ...] = Field(min_length=1, max_length=60)


class Config(Strict):
    category: Literal["wardrobe", "walkin"]
    height: int = Field(ge=100, le=10000)
    depth: int = Field(ge=100, le=3000)
    walls: tuple[Wall, ...] = Field(min_length=1, max_length=3)
    material: str = Field(min_length=1, max_length=40)
    doors: Literal["hinged", "sliding", "none"]
    mirror: bool = False
    handle: Literal["bar", "knob", "push"] = "bar"
    model_id: int | None = None


def parse(data: dict) -> Config:
    return Config.model_validate(data)


def dump(cfg: Config) -> dict:
    return cfg.model_dump(mode="json")


# ---------- geometry helpers (mirrored in frontend/js/geometry.js; keep in sync) ----------

def cell_count(width: int, c: dict) -> int:
    return max(1, ceil(width / c["cell_width"][1]))


def cell_width(wall: Wall) -> int:
    return wall.width // len(wall.cells)


def door_count(wall: Wall, doors: str, c: dict) -> int:
    if doors == "hinged":
        return len(wall.cells)
    if doors == "sliding":
        return max(2, ceil(wall.width / c["sliding_panel_max"]))
    return 0


def template_cell(name: str, index: int) -> Cell:
    if name == "hang":
        return Cell(kind="hang", shelves=1)
    if name == "shelves":
        return Cell(kind="shelves", shelves=6)
    if name == "drawers":
        return Cell(kind="drawers", shelves=3, drawers=4)
    pattern = (Cell(kind="hang", shelves=1), Cell(kind="shelves", shelves=4, drawers=2), Cell(kind="combo", shelves=1, drawers=2))
    return pattern[index % len(pattern)]


def resize_cells(cells: tuple[Cell, ...], n: int) -> tuple[Cell, ...]:
    return cells[:n] + (cells[-1],) * max(0, n - len(cells))


def normalize(cfg: Config, c: dict) -> Config:
    """Re-split every wall into cells no wider than the allowed maximum, keeping existing cells."""
    walls = tuple(w.model_copy(update={"cells": resize_cells(w.cells, cell_count(w.width, c))}) for w in cfg.walls)
    return cfg.model_copy(update={"walls": walls})


def new_config(category: Literal["wardrobe", "walkin"], c: dict, material: str) -> Config:
    width = 2400 if category == "wardrobe" else 2000
    walls_n = 1 if category == "wardrobe" else 2
    wall = Wall(width=width, cells=tuple(template_cell("mixed", i) for i in range(cell_count(width, c))))
    return Config(category=category, height=2400, depth=600, walls=(wall,) * walls_n, material=material,
                  doors="hinged" if category == "wardrobe" else "none")


# ---------- operations ----------

class SetDimensions(Strict):
    width: int | None = Field(default=None, ge=100, le=20000)
    height: int | None = Field(default=None, ge=100, le=10000)
    depth: int | None = Field(default=None, ge=100, le=3000)
    wall: int = Field(default=0, ge=0, le=2)


class SetCategory(Strict):
    category: Literal["wardrobe", "walkin"]
    walls: int = Field(1, ge=1, le=3)


class ApplyTemplate(Strict):
    name: Literal["mixed", "hang", "shelves", "drawers"]
    wall: int | None = Field(default=None, ge=0, le=2)


class UpdateCell(Strict):
    wall: int = Field(default=0, ge=0, le=2)
    cell: int = Field(ge=0, le=59)
    kind: CellKind | None = None
    shelves: int | None = Field(default=None, ge=0, le=20)
    drawers: int | None = Field(default=None, ge=0, le=20)


class SetAppearance(Strict):
    material: str | None = Field(default=None, min_length=1, max_length=40)
    doors: Literal["hinged", "sliding", "none"] | None = None
    mirror: bool | None = None
    handle: Literal["bar", "knob", "push"] | None = None


class Restore(Strict):
    """Undo / redo. services.mutate fills data from this design's own history, never from the caller."""
    data: Config


OPS: dict[str, type[Strict]] = {
    "restore": Restore,
    "set_dimensions": SetDimensions, "set_category": SetCategory, "apply_template": ApplyTemplate,
    "update_cell": UpdateCell, "set_appearance": SetAppearance,
}


def _wall_index(cfg: Config, i: int) -> int:
    if i >= len(cfg.walls):
        raise OpError(f"אין קיר מספר {i + 1}")
    return i


def _replace_wall(cfg: Config, i: int, wall: Wall) -> Config:
    return cfg.model_copy(update={"walls": cfg.walls[:i] + (wall,) + cfg.walls[i + 1:]})


def apply_op(cfg: Config, op: str, args: dict[str, Any], c: dict, materials: set[str]) -> Config:
    """Return a new configuration with one change applied. Raises OpError for an impossible request."""
    if op not in OPS:
        raise OpError(f"פעולה לא מוכרת: {op}")
    try:
        a = OPS[op].model_validate(args or {})
    except ValidationError as exc:
        raise OpError(f"ערכים לא תקינים: {exc.errors()[0]['msg']}") from exc

    if isinstance(a, SetDimensions):
        i = _wall_index(cfg, a.wall)
        if a.width is not None:
            cfg = _replace_wall(cfg, i, cfg.walls[i].model_copy(update={"width": a.width}))
        cfg = cfg.model_copy(update={k: v for k, v in (("height", a.height), ("depth", a.depth)) if v is not None})
    elif isinstance(a, SetCategory):
        n = 1 if a.category == "wardrobe" else max(1, min(a.walls, c["max_walls_walkin"]))
        walls = resize_walls(cfg.walls, n)
        cfg = cfg.model_copy(update={"category": a.category, "walls": walls,
                                     "doors": "none" if a.category == "walkin" else cfg.doors})
    elif isinstance(a, ApplyTemplate):
        targets = range(len(cfg.walls)) if a.wall is None else [_wall_index(cfg, a.wall)]
        for i in targets:
            w = cfg.walls[i]
            cells = tuple(template_cell(a.name, k) for k in range(len(w.cells)))
            cfg = _replace_wall(cfg, i, w.model_copy(update={"cells": cells}))
    elif isinstance(a, UpdateCell):
        i = _wall_index(cfg, a.wall)
        w = cfg.walls[i]
        if a.cell >= len(w.cells):
            raise OpError(f"אין תא מספר {a.cell + 1}")
        changes = {k: v for k, v in (("kind", a.kind), ("shelves", a.shelves), ("drawers", a.drawers)) if v is not None}
        cell = w.cells[a.cell].model_copy(update=changes)
        cells = w.cells[:a.cell] + (cell,) + w.cells[a.cell + 1:]
        cfg = _replace_wall(cfg, i, w.model_copy(update={"cells": cells}))
    elif isinstance(a, SetAppearance):
        if a.material is not None and a.material not in materials:
            raise OpError(f"חומר לא זמין: {a.material}")
        cfg = cfg.model_copy(update={k: v for k, v in a.model_dump().items() if v is not None})
    elif isinstance(a, Restore):
        if a.data.material != cfg.material and a.data.material not in materials:
            raise OpError(f"חומר לא זמין: {a.data.material}")
        cfg = a.data
    # Re-validate the whole object: model_copy does not run validators.
    return normalize(Config.model_validate(dump(cfg)), c)


def resize_walls(walls: tuple[Wall, ...], n: int) -> tuple[Wall, ...]:
    return walls[:n] + (walls[-1],) * max(0, n - len(walls))


# ---------- validation ----------

def _label(cfg: Config, wall: int, cell: int | None = None) -> str:
    parts = [f"קיר {wall + 1}"] if len(cfg.walls) > 1 else []
    if cell is not None:
        parts.append(f"תא {cell + 1}")
    return ", ".join(parts)


def _issue(code: str, message: str, fix_label: str | None = None, op: str | None = None,
           args: dict | None = None, wall: int | None = None, cell: int | None = None) -> dict:
    fix = {"label": fix_label, "op": op, "args": args} if op else None
    return {"code": code, "message": message, "wall": wall, "cell": cell, "fix": fix}


def _cm(mm: int) -> str:
    return f"{mm / 10:g}"


def validate(cfg: Config, c: dict) -> list[dict]:
    """Basic validation (D09): dimension bounds, known incompatibilities and internal collisions."""
    issues: list[dict] = []
    for dim in ("height", "depth"):
        lo, hi = c[dim]
        value = getattr(cfg, dim)
        if not lo <= value <= hi:
            name = {"height": "הגובה", "depth": "העומק"}[dim]
            issues.append(_issue(f"{dim}_range", f"{name} צריך להיות בין {_cm(lo)} ל-{_cm(hi)} ס״מ.",
                                 f"קביעת {name} ל-{_cm(min(max(value, lo), hi))} ס״מ", "set_dimensions",
                                 {dim: min(max(value, lo), hi)}))
    if cfg.category == "wardrobe" and len(cfg.walls) != 1:
        issues.append(_issue("walls_count", "ארון רגיל בנוי מקיר אחד.", "השארת קיר אחד", "set_category",
                             {"category": "wardrobe"}))
    if cfg.category == "walkin" and len(cfg.walls) > c["max_walls_walkin"]:
        issues.append(_issue("walls_count", f"חדר ארונות תומך בעד {c['max_walls_walkin']} קירות.", "צמצום מספר הקירות",
                             "set_category", {"category": "walkin", "walls": c["max_walls_walkin"]}))

    interior = cfg.height - 2 * c["panel"]
    has_rail = False
    for wi, wall in enumerate(cfg.walls):
        lo, hi = c["width"]
        if not lo <= wall.width <= hi:
            fixed = min(max(wall.width, lo), hi)
            issues.append(_issue("width_range", f"{_label(cfg, wi) + ': ' if len(cfg.walls) > 1 else ''}הרוחב צריך להיות בין {_cm(lo)} ל-{_cm(hi)} ס״מ.",
                                 f"קביעת הרוחב ל-{_cm(fixed)} ס״מ", "set_dimensions", {"width": fixed, "wall": wi}, wall=wi))
        cw = cell_width(wall)
        if cw < c["cell_width"][0]:
            issues.append(_issue("cell_narrow", f"{_label(cfg, wi)}: התאים צרים מדי ({_cm(cw)} ס״מ).".lstrip(": "),
                                 None, wall=wi))
        for ci, cell in enumerate(wall.cells):
            rail = cell.kind in RAIL_KINDS
            has_rail = has_rail or rail
            where = _label(cfg, wi, ci)
            if cell.shelves > c["max_count"] or cell.drawers > c["max_count"]:
                issues.append(_issue("count_range", f"{where}: מותר עד {c['max_count']} מדפים ו-{c['max_count']} מגירות.",
                                     "הקטנה למספר המותר", "update_cell",
                                     {"wall": wi, "cell": ci, "shelves": min(cell.shelves, c["max_count"]),
                                      "drawers": min(cell.drawers, c["max_count"])}, wi, ci))
                continue
            if cell.drawers and cw < c["drawer_min_cell_width"]:
                issues.append(_issue("drawer_narrow", f"{where}: מגירה דורשת תא ברוחב {_cm(c['drawer_min_cell_width'])} ס״מ לפחות.",
                                     "הסרת המגירות מהתא", "update_cell", {"wall": wi, "cell": ci, "drawers": 0}, wi, ci))
                continue
            used = cell.drawers * c["drawer_height"] + (c["hang_height"] if rail else 0) + cell.shelves * c["shelf_gap"]
            if used > interior:
                free = interior - (c["hang_height"] if rail else 0)
                drawers = max(0, min(cell.drawers, free // c["drawer_height"]))
                shelves = max(0, min(cell.shelves, (free - drawers * c["drawer_height"]) // c["shelf_gap"]))
                issues.append(_issue("collision", f"{where}: המגירות והמדפים מתנגשים{' באזור התלייה' if rail else ''} — אין מספיק גובה.",
                                     "הקטנת מספר המגירות והמדפים", "update_cell",
                                     {"wall": wi, "cell": ci, "drawers": drawers, "shelves": shelves}, wi, ci))
    if has_rail and cfg.depth < c["rail_min_depth"]:
        issues.append(_issue("rail_depth", f"מוט תלייה דורש עומק של {_cm(c['rail_min_depth'])} ס״מ לפחות.",
                             f"הגדלת העומק ל-{_cm(c['rail_min_depth'])} ס״מ", "set_dimensions", {"depth": c["rail_min_depth"]}))
    return issues
