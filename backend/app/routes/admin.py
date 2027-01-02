"""Business administration (D14): orders/review, customers, catalog, materials, price lists, dimension limits."""
from typing import Literal

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, ConfigDict, Field, model_validator
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from .. import cutlist, domain, nesting, workflow
from ..db import CatalogModel, Configuration, Material, Order, RuleSet, User, audit, get_db
from ..rules import DEFAULTS, active_rules
from ..security import error, require_admin
from ..services import version_data
from .public import model_view, user_view

router = APIRouter(prefix="/admin")


# ---------- orders ----------

def _order(db: Session, order_id: int) -> Order:
    order = db.get(Order, order_id)
    if order is None:
        raise error(404, "not_found", "ההזמנה לא נמצאה")
    return order


@router.get("/orders")
def orders(status: str | None = None, admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    q = select(Order).order_by(Order.id.desc())
    if status:
        q = q.where(Order.status == status)
    return [workflow.order_view(db, o, admin=True) for o in db.scalars(q)]


@router.get("/orders/{order_id}")
def order(order_id: int, admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    return workflow.order_view(db, _order(db, order_id), admin=True)


class ReviewIn(BaseModel):
    notes: str = Field(default="", max_length=2000)


@router.post("/orders/{order_id}/review")
def approve(order_id: int, body: ReviewIn, admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    return workflow.order_view(db, workflow.approve(db, admin, _order(db, order_id), body.notes), admin=True)


@router.post("/orders/{order_id}/revision")
def revision(order_id: int, body: ReviewIn, admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    """The carpenter edits the order's design via PATCH /configurations/{id} first, then sends it here."""
    return workflow.order_view(db, workflow.revise(db, admin, _order(db, order_id), body.notes), admin=True)


@router.get("/orders/{order_id}/cutlist")
def order_cutlist(order_id: int, admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    """Cut list for the version that both the carpenter and the customer approved (task 13)."""
    order = _order(db, order_id)
    if order.status not in (workflow.PAYMENT_PENDING, workflow.PAID):
        raise error(409, "not_approved", "רשימת חיתוך זמינה רק לעיצוב שאושר על ידי הנגר והלקוח")
    rule = active_rules(db, "constraints")
    cfg = domain.parse(version_data(db, order.config_id, order.current_version))
    return {"order_id": order.id, "version": order.current_version, "constraints_version": rule.version,
            "material": cfg.material, **cutlist.build(cfg, rule.data),
            # For the 3D view of one scanned board (task 34). The design and the rules only: no customer details.
            "design": cfg.model_dump(), "constraints": rule.data}


@router.get("/orders/{order_id}/nesting")
def order_nesting(order_id: int, length: int = Query(2440, ge=100, le=10000), width: int = Query(1220, ge=100, le=10000),
                  kerf: int = Query(3, ge=0, le=20), allow_rotation: bool = False,
                  admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    """The boards of the approved cut list laid out on raw sheets (task 14)."""
    listing = order_cutlist(order_id, admin, db)
    if not listing["available"]:
        raise error(409, "cutlist_unavailable", "רשימת החיתוך לא זמינה: חסרים כללים במגבלות המידות")
    rows = [{"part": b["label"], "material": b["material"], "thickness_mm": b["thickness"],
             "length_mm": b["length"], "width_mm": b["width"], "quantity": b["qty"]} for b in listing["boards"]]
    try:
        result = nesting.optimize(rows, length, width, kerf, allow_rotation)
    except ValueError as exc:
        raise error(422, "invalid_nesting", str(exc)) from exc
    return {**result, "order_id": order_id, "version": listing["version"],
            "constraints_version": listing["constraints_version"]}


@router.get("/customers")
def customers(admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    counts = {cid: n for cid, n in db.execute(select(Order.customer_id, func.count()).group_by(Order.customer_id))}
    users = db.scalars(select(User).where(User.role == "customer").order_by(User.id.desc()))
    return [{**user_view(u), "orders": counts.get(u.id, 0), "created_at": u.created_at.isoformat()} for u in users]


# ---------- catalog ----------

@router.get("/catalog/models")
def all_models(admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    return [model_view(db, m) for m in db.scalars(select(CatalogModel).order_by(CatalogModel.sort, CatalogModel.id))]


class ModelIn(BaseModel):
    config_id: str = Field(max_length=40)
    title: str = Field(min_length=2, max_length=120)
    description: str = Field(default="", max_length=2000)
    fixed_price: int | None = Field(default=None, ge=0, le=10_000_000)


@router.post("/catalog/models")
def create_model(body: ModelIn, admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    """Turn a configuration designed in the configurator into a catalog model."""
    conf = db.get(Configuration, body.config_id)
    if conf is None:
        raise error(404, "not_found", "העיצוב לא נמצא")
    template = {k: v for k, v in conf.data.items() if k != "model_id"}
    m = CatalogModel(category=template["category"], title=body.title, description=body.description,
                     template={**template, "model_id": None}, fixed_price=body.fixed_price)
    db.add(m)
    audit(db, admin.id, "catalog.create", "catalog_model", title=body.title)
    db.commit()
    return model_view(db, m)


class ModelPatch(BaseModel):
    title: str | None = Field(default=None, min_length=2, max_length=120)
    description: str | None = Field(default=None, max_length=2000)
    fixed_price: int | None = Field(default=None, ge=0, le=10_000_000)
    clear_fixed_price: bool = False
    active: bool | None = None
    sort: int | None = Field(default=None, ge=0, le=10000)


@router.patch("/catalog/models/{model_id}")
def patch_model(model_id: int, body: ModelPatch, admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    m = db.get(CatalogModel, model_id)
    if m is None:
        raise error(404, "not_found", "הדגם לא נמצא")
    for key in ("title", "description", "fixed_price", "active", "sort"):
        value = getattr(body, key)
        if value is not None:
            setattr(m, key, value)
    if body.clear_fixed_price:
        m.fixed_price = None
    audit(db, admin.id, "catalog.update", f"catalog_model:{m.id}")
    db.commit()
    return model_view(db, m)


class MaterialIn(BaseModel):
    code: str = Field(min_length=2, max_length=40, pattern=r"^[a-z0-9_]+$")
    name: str = Field(min_length=1, max_length=80)
    color: str = Field(pattern=r"^#[0-9a-fA-F]{6}$")
    edge: str = Field(pattern=r"^#[0-9a-fA-F]{6}$")
    active: bool = True
    sort: int = Field(default=0, ge=0, le=10000)


@router.get("/materials")
def materials(admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    return [{"code": m.code, "name": m.name, "color": m.color, "edge": m.edge, "active": m.active, "sort": m.sort}
            for m in db.scalars(select(Material).order_by(Material.sort))]


@router.put("/materials/{code}")
def upsert_material(code: str, body: MaterialIn, admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    if code != body.code:
        raise error(422, "code_mismatch", "קוד החומר לא תואם")
    m = db.get(Material, code) or Material(code=code)
    for key, value in body.model_dump().items():
        setattr(m, key, value)
    db.add(m)
    audit(db, admin.id, "material.upsert", f"material:{code}")
    db.commit()
    return body


# ---------- versioned rules ----------

Pair = tuple[int, int]


class SheetIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    material: str = Field(min_length=1, max_length=40)
    thickness: int = Field(ge=1, le=100)


class CutlistIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    back: SheetIn
    drawer_box: SheetIn
    drawer_bottom: SheetIn
    slide_gap: int = Field(ge=0, le=100)
    drawer_box_clearance: int = Field(ge=0, le=500)
    drawer_back_clearance: int = Field(ge=0, le=500)
    door_gap: int = Field(ge=0, le=20)


class ConstraintsIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    example: bool = True
    width: Pair
    height: Pair
    depth: Pair
    cell_width: Pair
    panel: int = Field(ge=1, le=100)
    rail_min_depth: int = Field(ge=0, le=2000)
    drawer_min_cell_width: int = Field(ge=0, le=3000)
    drawer_height: int = Field(ge=50, le=1000)
    hang_height: int = Field(ge=0, le=3000)
    shelf_gap: int = Field(ge=50, le=1000)
    sliding_panel_max: int = Field(ge=300, le=3000)
    max_walls_walkin: int = Field(ge=1, le=3)
    max_count: int = Field(ge=0, le=20)
    cutlist: CutlistIn | None = None  # optional: rule sets published before task 13 have none

    @model_validator(mode="after")
    def ranges(self):
        for name in ("width", "height", "depth", "cell_width"):
            lo, hi = getattr(self, name)
            if not 0 < lo <= hi:
                raise ValueError(f"{name}: min must be positive and not above max")
        if self.cutlist and self.cutlist.drawer_box_clearance >= self.drawer_height:
            raise ValueError("cutlist.drawer_box_clearance: must be smaller than drawer_height")
        return self


Money = Field(ge=0, le=1_000_000)


class PricingIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    example: bool = True
    currency: Literal["ILS"] = "ILS"  # other currencies TBD (T02)
    body_per_m2: int = Money
    material_pct: dict[str, int]
    door: dict[Literal["hinged", "sliding", "none"], int]
    mirror: int = Money
    handle: dict[Literal["bar", "knob", "push"], int]
    shelf: int = Money
    drawer: int = Money
    rail: int = Money

    @model_validator(mode="after")
    def non_negative(self):
        for table in (self.material_pct, self.door, self.handle):
            if any(v < 0 or v > 1_000_000 for v in table.values()):
                raise ValueError("values must be between 0 and 1,000,000")
        return self


RULE_SCHEMAS = {"constraints": ConstraintsIn, "pricing": PricingIn}


@router.get("/rules/{kind}")
def get_rules(kind: Literal["constraints", "pricing"], admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    rule = active_rules(db, kind)
    # Sections added to the defaults after this version was published (e.g. "cutlist"): shown in the form,
    # but active only once the admin publishes them.
    missing = {k: v for k, v in DEFAULTS[kind].items() if k not in rule.data}
    return {"kind": kind, "version": rule.version, "data": rule.data, "created_at": rule.created_at.isoformat(),
            "missing_defaults": missing}


@router.put("/rules/{kind}")
def put_rules(kind: Literal["constraints", "pricing"], body: dict, admin: User = Depends(require_admin),
              db: Session = Depends(get_db)):
    """Publishes a new version. Stored quotes keep their own snapshot, so history never changes."""
    try:
        data = RULE_SCHEMAS[kind].model_validate(body).model_dump(mode="json", exclude_none=True)
    except ValueError as exc:
        raise error(422, "invalid_rules", f"חוקים לא תקינים: {exc}") from exc
    version = active_rules(db, kind).version + 1
    db.add(RuleSet(kind=kind, version=version, data=data, author_id=admin.id))
    audit(db, admin.id, f"rules.{kind}.publish", f"rules:{kind}", version=version)
    db.commit()
    return {"kind": kind, "version": version, "data": data}

