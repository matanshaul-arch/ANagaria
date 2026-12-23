"""Auth, catalog and option endpoints."""
from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, EmailStr, Field
from sqlalchemy import select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from .. import crm, services, settings
from ..db import CatalogModel, Material, User, audit, get_db
from ..rules import active_rules
from ..security import (RateLimiter, client_ip, error, hash_password, make_token, require_user,
                        verify_password)

router = APIRouter()
limiter = RateLimiter(settings.AUTH_RATE_PER_MINUTE)


def limit_auth(request: Request) -> None:
    limiter.check(client_ip(request))


class RegisterIn(BaseModel):
    name: str = Field(min_length=2, max_length=120)
    email: EmailStr
    phone: str = Field(min_length=7, max_length=20, pattern=r"^[0-9+\-\s()]+$")
    password: str = Field(min_length=8, max_length=200)


class LoginIn(BaseModel):
    email: EmailStr
    password: str = Field(min_length=1, max_length=200)


def user_view(user: User) -> dict:
    return {"id": user.id, "name": user.name, "email": crm.visible_email(user.email), "phone": user.phone, "role": user.role}


@router.post("/auth/register", dependencies=[Depends(limit_auth)])
def register(body: RegisterIn, db: Session = Depends(get_db)):
    email = body.email.lower()
    # A lead the carpenter typed in has no password yet. Registering with the same email takes over that account, so the
    # history stays with the person. Only a customer account without a password can be taken over, never an admin or a used one.
    user = db.scalars(select(User).where(User.email == email, User.role == "customer",
                                         User.password_hash == crm.UNUSABLE_PASSWORD).with_for_update()).first()
    if user is not None:
        # One conditional UPDATE, so of two simultaneous registrations only one can win. The carpenter's name and phone
        # stay: anyone can type an email here, and the card must not be rewritten by whoever got there first.
        won = db.execute(update(User).where(User.id == user.id, User.password_hash == crm.UNUSABLE_PASSWORD)
                         .values(password_hash=hash_password(body.password)))
        if won.rowcount != 1:
            db.rollback()
            raise error(409, "email_taken", "כבר קיים חשבון עם האימייל הזה. נסו להתחבר.")
        db.refresh(user)
        audit(db, user.id, "auth.lead.claimed", f"customer:{user.id}")
    else:
        user = User(name=body.name.strip(), email=email, phone=body.phone.strip(), password_hash=hash_password(body.password))
        db.add(user)
    try:
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise error(409, "email_taken", "כבר קיים חשבון עם האימייל הזה. נסו להתחבר.") from exc
    return {"token": make_token(user), "user": user_view(user)}


@router.post("/auth/login", dependencies=[Depends(limit_auth)])
def login(body: LoginIn, db: Session = Depends(get_db)):
    user = db.scalars(select(User).where(User.email == body.email.lower())).first()
    if user is None or not verify_password(body.password, user.password_hash):
        raise error(401, "bad_credentials", "האימייל או הסיסמה שגויים")
    return {"token": make_token(user), "user": user_view(user)}


@router.get("/auth/me")
def me(user: User = Depends(require_user)):
    return user_view(user)


def model_view(db: Session, m: CatalogModel, rules: tuple | None = None) -> dict:
    ev = services.evaluate(db, {**m.template, "model_id": m.id}, rules)
    return {"id": m.id, "category": m.category, "title": m.title, "description": m.description,
            "template": m.template, "fixed_price": m.fixed_price, "active": m.active, "price": ev["quote"]}


@router.get("/catalog/models")
def catalog(db: Session = Depends(get_db)):
    models = db.scalars(select(CatalogModel).where(CatalogModel.active.is_(True)).order_by(CatalogModel.sort, CatalogModel.id))
    rules = services.current_rules(db)
    return [model_view(db, m, rules) for m in models]


@router.get("/catalog/models/{model_id}")
def catalog_model(model_id: int, db: Session = Depends(get_db)):
    m = db.get(CatalogModel, model_id)
    if m is None or not m.active:
        raise error(404, "not_found", "הדגם לא נמצא")
    return model_view(db, m)


@router.get("/catalog/options")
def options(db: Session = Depends(get_db)):
    materials = db.scalars(select(Material).where(Material.active.is_(True)).order_by(Material.sort, Material.code))
    pricing = active_rules(db, "pricing").data
    return {
        "constraints": active_rules(db, "constraints").data,
        "materials": [{"code": m.code, "name": m.name, "color": m.color, "edge": m.edge,
                       "price_pct": pricing.get("material_pct", {}).get(m.code)} for m in materials],
        "currency": pricing.get("currency"),
        "example_prices": bool(pricing.get("example")),
    }
