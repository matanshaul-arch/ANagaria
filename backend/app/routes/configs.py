"""Configuration drafts: create, read, version-checked change, save/claim, and order submission."""
import time
from typing import Any, Literal

from fastapi import APIRouter, Depends, Header, Request
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import services, settings, workflow
from ..db import Configuration, User, get_db
from ..security import RateLimiter, client_ip, error, make_share_token, optional_user, read_share_token, require_user

router = APIRouter()
limiter = RateLimiter(settings.DESIGN_RATE_PER_MINUTE)


class CreateIn(BaseModel):
    category: Literal["wardrobe", "walkin"] | None = None
    model_id: int | None = None


class ChangeIn(BaseModel):
    expected_version: int = Field(ge=1)
    op: str = Field(max_length=40)
    args: dict[str, Any] = Field(default_factory=dict)
    expected_pricing_version: int | None = Field(default=None, ge=1)


class Alternative(BaseModel):
    label: str = Field(min_length=1, max_length=100)
    op: Literal["set_appearance", "update_cell", "set_dimensions", "apply_template"]
    args: dict[str, Any]


class CompareIn(BaseModel):
    alternatives: list[Alternative] = Field(min_length=2, max_length=2)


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
def create(body: CreateIn, request: Request, user: User | None = Depends(optional_user), db: Session = Depends(get_db)):
    limiter.check(client_ip(request))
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
         db: Session = Depends(get_db)):
    return services.view(db, services.load_config(db, config_id, user, x_guest_token))


@router.patch("/configurations/{config_id}")
def change(config_id: str, body: ChangeIn, user: User | None = Depends(optional_user),
           x_guest_token: str | None = Header(default=None), db: Session = Depends(get_db)):
    conf = services.load_config(db, config_id, user, x_guest_token, write=True)
    if body.expected_pricing_version is not None:
        from ..rules import active_rules
        from ..security import error
        if active_rules(db, "pricing").version != body.expected_pricing_version:
            raise error(409, "stale_pricing", "המחיר השתנה. יש לבצע השוואה מחדש.")
    source = "admin" if user and user.role == "admin" and conf.owner_id != user.id else "manual"
    conf = services.mutate(db, conf, body.expected_version, body.op, body.args, user, source)
    return services.view(db, conf)


@router.post("/configurations/{config_id}/compare")
def compare(config_id: str, body: CompareIn, user: User | None = Depends(optional_user),
            x_guest_token: str | None = Header(default=None), db: Session = Depends(get_db)):
    conf = services.load_config(db, config_id, user, x_guest_token, write=True)
    return services.compare(db, conf, [a.model_dump() for a in body.alternatives])


@router.post("/configurations/{config_id}/validate")
def validate(config_id: str, user: User | None = Depends(optional_user),
             x_guest_token: str | None = Header(default=None), db: Session = Depends(get_db)):
    return services.evaluate(db, services.load_config(db, config_id, user, x_guest_token).data)["issues"]


@router.post("/configurations/{config_id}/quote")
def quote(config_id: str, user: User | None = Depends(optional_user),
          x_guest_token: str | None = Header(default=None), db: Session = Depends(get_db)):
    return services.evaluate(db, services.load_config(db, config_id, user, x_guest_token).data)["quote"]


def _claim(conf, user: User, guest_token: str | None) -> None:
    """A guest draft goes to whoever holds its token; an admin looking at it must not take it over."""
    if conf.owner_id is None and (user.role != "admin" or (guest_token and guest_token == conf.guest_token)):
        conf.owner_id, conf.guest_token = user.id, None


@router.post("/configurations/{config_id}/save")
def save(config_id: str, user: User = Depends(require_user), x_guest_token: str | None = Header(default=None),
         db: Session = Depends(get_db)):
    """Saving requires registration (D13). A guest draft is claimed by the account that saves it."""
    conf = services.load_config(db, config_id, user, x_guest_token)
    _claim(conf, user, x_guest_token)
    conf.saved = True
    db.commit()
    return services.view(db, conf)


class SubmitIn(BaseModel):
    """What the customer saw when pressing submit."""
    expected_version: int = Field(ge=1)
    expected_total: int | None


@router.post("/configurations/{config_id}/submit")
def submit(config_id: str, body: SubmitIn, user: User = Depends(require_user), x_guest_token: str | None = Header(default=None),
           db: Session = Depends(get_db)):
    conf = services.load_config(db, config_id, user, x_guest_token, write=True)
    _claim(conf, user, x_guest_token)
    db.flush()
    order = workflow.submit(db, user, conf, (body.expected_version, body.expected_total))
    return workflow.order_view(db, order)
