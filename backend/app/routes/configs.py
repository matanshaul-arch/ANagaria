"""Configuration drafts: create, read, version-checked change, save/claim, and order submission."""
import time
from datetime import timezone
from typing import Annotated, Any, Literal

from fastapi import APIRouter, Depends, Header, Request
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import packing, services, workflow
from ..db import Configuration, ConfigurationVersion, User, get_db
from ..security import RateLimiter, client_ip, error, make_share_token, optional_user, read_share_token, require_user

router = APIRouter()
pack_limiter = RateLimiter(30)  # the search costs more than an ordinary request, and guests may ask


class CreateIn(BaseModel):
    category: Literal["wardrobe", "walkin"] | None = None
    model_id: int | None = None


class ChangeIn(BaseModel):
    expected_version: int = Field(ge=1)
    op: str = Field(max_length=40)
    args: dict[str, Any] = Field(default_factory=dict)
    expected_total: float | None = None  # the price the customer saw when choosing; a different one is refused


class Alternative(BaseModel):
    label: str = Field(min_length=1, max_length=100)
    op: Literal["set_appearance", "update_cell", "set_dimensions", "apply_template"]
    args: dict[str, Any]


class CompareIn(BaseModel):
    alternatives: list[Alternative] = Field(min_length=2, max_length=2)


Count = Annotated[int, Field(ge=0, le=packing.MAX_ITEMS)]


class PackIn(BaseModel):
    expected_version: int = Field(ge=1)
    items: dict[Literal["dress", "shirt", "trousers", "sweater", "shoes"], Count]


class CellIn(BaseModel):
    wall: int = Field(ge=0)
    cell: int = Field(ge=0)
    kind: str = Field(max_length=20)
    shelves: int = Field(ge=0)
    drawers: int = Field(ge=0)


class CellsIn(BaseModel):
    expected_version: int = Field(ge=1)
    cells: list[CellIn] = Field(min_length=1, max_length=300)


class SubmitIn(BaseModel):
    expected_version: int = Field(ge=1)


SHARE_TTL_SECONDS = 7 * 24 * 60 * 60


class ShareRead(BaseModel):
    token: str = Field(min_length=1, max_length=256)


@router.post("/configurations/{config_id}/share")
def share(config_id: str, user: User | None = Depends(optional_user),
          x_guest_token: str | None = Header(default=None), db: Session = Depends(get_db)):
    conf = services.load_config(db, config_id, user, x_guest_token)
    if conf.owner_id is not None and (user is None or user.id != conf.owner_id):
        raise error(404, "not_found", "העיצוב לא נמצא")
    expires = int(time.time()) + SHARE_TTL_SECONDS
    return {"token": make_share_token(conf.id, conf.version, expires), "expires": expires}


@router.post("/shared-designs/read")
def read_shared(body: ShareRead, db: Session = Depends(get_db)):
    claims = read_share_token(body.token)
    if claims is None:
        raise error(404, "invalid_share", "קישור השיתוף אינו תקף או שפג תוקפו")
    config_id, version, expires = claims
    data = services.version_data(db, config_id, version)
    return {"data": data, "version": version, "expires": expires, **services.evaluate(db, data)}


@router.post("/configurations")
def create(body: CreateIn, user: User | None = Depends(optional_user), db: Session = Depends(get_db)):
    conf = services.create_config(db, user, body.category, body.model_id)
    return services.view(db, conf, guest_token=True)


@router.get("/configurations")
def my_designs(user: User = Depends(require_user), db: Session = Depends(get_db)):
    confs = db.scalars(select(Configuration).where(Configuration.owner_id == user.id, Configuration.saved.is_(True))
                       .order_by(Configuration.updated_at.desc()))
    return [{"id": c.id, "version": c.version, "data": c.data, "locked": c.locked,
             "updated_at": c.updated_at.isoformat()} for c in confs]


@router.get("/configurations/{config_id}")
def read(config_id: str, user: User | None = Depends(optional_user), x_guest_token: str | None = Header(default=None),
         x_invite_token: str | None = Header(default=None), db: Session = Depends(get_db)):
    return services.view(db, services.load_config(db, config_id, user, x_guest_token, invite=x_invite_token))


MAX_VERSIONS = 200


@router.get("/configurations/{config_id}/versions")
def versions(config_id: str, user: User | None = Depends(optional_user), x_guest_token: str | None = Header(default=None),
             db: Session = Depends(get_db)):
    """The design's history, oldest first, for the time machine (task 30). Read only, and no author ids."""
    services.load_config(db, config_id, user, x_guest_token)
    query = select(ConfigurationVersion).where(ConfigurationVersion.config_id == config_id)
    rows = list(db.scalars(query.order_by(ConfigurationVersion.version.desc()).limit(MAX_VERSIONS)))[::-1]
    if rows and rows[0].version > 1:  # a long history keeps the first drawing and the latest changes
        rows[0] = db.scalars(query.where(ConfigurationVersion.version == 1)).one()
    return [{"version": r.version, "data": r.data, "source": r.source,
             "created_at": r.created_at.replace(tzinfo=r.created_at.tzinfo or timezone.utc).isoformat()} for r in rows]


@router.patch("/configurations/{config_id}")
def change(config_id: str, body: ChangeIn, user: User | None = Depends(optional_user),
           x_guest_token: str | None = Header(default=None), x_invite_token: str | None = Header(default=None),
           db: Session = Depends(get_db)):
    conf = services.load_config(db, config_id, user, x_guest_token, write=True, invite=x_invite_token)
    if body.expected_total is not None and body.expected_version == conf.version:
        if services.preview(db, conf, body.op, body.args)["quote"]["total"] != body.expected_total:
            raise error(409, "stale_price", "המחיר השתנה. יש לבצע השוואה מחדש.")
    source = "admin" if user and user.role == "admin" and conf.owner_id != user.id else "manual"
    if not services.can_read(conf, user, x_guest_token):
        source = "partner"
    conf = services.mutate(db, conf, body.expected_version, body.op, body.args, user, source)
    return services.view(db, conf)


@router.patch("/configurations/{config_id}/cells")
def change_cells(config_id: str, body: CellsIn, user: User | None = Depends(optional_user),
                 x_guest_token: str | None = Header(default=None), db: Session = Depends(get_db)):
    """An accepted suggestion (task 24), or its undo: ordinary update_cell operations that succeed or fail together."""
    conf = services.load_config(db, config_id, user, x_guest_token, write=True)
    source = "admin" if user and user.role == "admin" and conf.owner_id != user.id else "manual"
    ops = [("update_cell", cell.model_dump()) for cell in body.cells]
    return services.view(db, services.mutate_all(db, conf, body.expected_version, ops, user, source))


@router.post("/configurations/{config_id}/packing")
def pack(config_id: str, body: PackIn, request: Request, user: User | None = Depends(optional_user),
         x_guest_token: str | None = Header(default=None), db: Session = Depends(get_db)):
    """A suggestion only (task 24): nothing is stored, neither the design nor the list of clothes."""
    pack_limiter.check(client_ip(request))
    conf = services.load_config(db, config_id, user, x_guest_token, write=True)
    return services.suggest_packing(db, conf, body.expected_version, body.items)
@router.post("/configurations/{config_id}/compare")
def compare(config_id: str, body: CompareIn, user: User | None = Depends(optional_user),
            x_guest_token: str | None = Header(default=None), db: Session = Depends(get_db)):
    conf = services.load_config(db, config_id, user, x_guest_token, write=True)
    return services.compare(db, conf, [a.model_dump() for a in body.alternatives])


@router.post("/configurations/{config_id}/validate")
def validate(config_id: str, user: User | None = Depends(optional_user), x_guest_token: str | None = Header(default=None),
             x_invite_token: str | None = Header(default=None), db: Session = Depends(get_db)):
    conf = services.load_config(db, config_id, user, x_guest_token, invite=x_invite_token)
    return services.evaluate(db, conf.data)["issues"]


@router.post("/configurations/{config_id}/quote")
def quote(config_id: str, user: User | None = Depends(optional_user), x_guest_token: str | None = Header(default=None),
          x_invite_token: str | None = Header(default=None), db: Session = Depends(get_db)):
    conf = services.load_config(db, config_id, user, x_guest_token, invite=x_invite_token)
    return services.evaluate(db, conf.data)["quote"]


@router.post("/configurations/{config_id}/save")
def save(config_id: str, user: User = Depends(require_user), x_guest_token: str | None = Header(default=None),
         db: Session = Depends(get_db)):
    """Saving requires registration (D13). A guest draft is claimed by the account that saves it."""
    conf = services.load_config(db, config_id, user, x_guest_token)
    if conf.owner_id is None:
        conf.owner_id, conf.guest_token = user.id, None
    conf.saved = True
    db.commit()
    return services.view(db, conf)


@router.post("/configurations/{config_id}/submit")
def submit(config_id: str, body: SubmitIn | None = None, user: User = Depends(require_user),
           x_guest_token: str | None = Header(default=None), db: Session = Depends(get_db)):
    conf = services.load_config(db, config_id, user, x_guest_token, write=True)
    if conf.owner_id is None:
        conf.owner_id, conf.guest_token = user.id, None
        db.flush()
    order = workflow.submit(db, user, conf, body.expected_version if body else None)
    return workflow.order_view(db, order)
