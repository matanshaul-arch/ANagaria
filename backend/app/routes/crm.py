"""CRM for the carpenter (admin only): customer cards, notes, follow-up tasks, search and export."""
import secrets
from datetime import date, datetime, timedelta, timezone
from typing import Literal

from fastapi import APIRouter, Depends, Query, Response
from pydantic import BaseModel, ConfigDict, EmailStr, Field, field_validator
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from .. import crm
from ..db import (CrmInteraction, CrmNote, CrmTask, CustomerAcceptance, CustomerProfile, Order, Payment, PaymentEvent,
                  ProfessionalReview, User, audit, get_db, now)
from ..security import error, require_admin

router = APIRouter(prefix="/admin/crm")
Stage = Literal["lead", "review", "waiting_customer", "waiting_payment", "customer", "lost", "dormant"]


def _customer(db: Session, customer_id: int) -> User:
    user = db.get(User, customer_id)
    if user is None or user.role != "customer":
        raise error(404, "not_found", "הלקוח לא נמצא")
    return user


def _own_order(db: Session, customer_id: int, order_id: int | None) -> None:
    if order_id is None:
        return
    order = db.get(Order, order_id)
    if order is None or order.customer_id != customer_id:
        raise error(422, "order_mismatch", "ההזמנה אינה שייכת ללקוח הזה")


def _page(rows: list[dict], limit: int, offset: int) -> dict:
    return {"total": len(rows), "items": rows[offset:offset + limit]}


# ---------- board and reports ----------

@router.get("/board")
def pipeline(per_stage: int = Query(20, ge=1, le=100), admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    return {"columns": crm.board(crm.customer_rows(db), per_stage)}


@router.get("/overview")
def overview(admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    return crm.overview(db, crm.customer_rows(db))


# ---------- customers ----------

@router.get("/customers")
def customers(q: str | None = Query(None, max_length=100), stage: Stage | None = None,
              tag: str | None = Query(None, max_length=crm.MAX_TAG_LENGTH), due: Literal["today", "overdue"] | None = None,
              limit: int = Query(50, ge=1, le=100), offset: int = Query(0, ge=0),
              admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    return _page(crm.filtered(crm.customer_rows(db, q), stage, tag, due), limit, offset)


@router.get("/customers/{customer_id}")
def customer_card(customer_id: int, admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    user = _customer(db, customer_id)
    row = crm.customer_rows(db, user_id=user.id)[0]
    orders = list(db.scalars(select(Order).where(Order.customer_id == user.id).order_by(Order.id.desc())))
    ids = [o.id for o in orders]
    events = [{"at": o.created_at.isoformat(), "kind": "order_submitted", "order_id": o.id} for o in orders]
    if ids:
        for r in db.scalars(select(ProfessionalReview).where(ProfessionalReview.order_id.in_(ids))):
            events.append({"at": r.created_at.isoformat(), "order_id": r.order_id,
                           "kind": "review_approved" if r.outcome == "approved" else "review_revised"})
        for a in db.scalars(select(CustomerAcceptance).where(CustomerAcceptance.order_id.in_(ids))):
            events.append({"at": a.created_at.isoformat(), "kind": "customer_accepted", "order_id": a.order_id})
        payments = list(db.scalars(select(Payment).where(Payment.order_id.in_(ids), Payment.status.in_(("paid", "failed")))))
        # The link was created earlier than it was paid; the provider's event holds the real time.
        happened = {(e.provider_ref, e.result): e.created_at for e in db.scalars(
            select(PaymentEvent).where(PaymentEvent.provider_ref.in_([p.provider_ref for p in payments]),
                                       PaymentEvent.result.in_(("paid", "failed"))))}
        for p in payments:
            at = happened.get((p.provider_ref, p.status), p.created_at)
            events.append({"at": at.isoformat(), "kind": f"payment_{p.status}", "order_id": p.order_id})
    contacts = list(db.scalars(select(CrmInteraction).where(CrmInteraction.customer_id == user.id)
                               .order_by(CrmInteraction.occurred_at.desc(), CrmInteraction.id.desc())))
    events += [{"at": i.occurred_at.isoformat(), "kind": f"interaction_{i.kind}", "order_id": i.order_id} for i in contacts]
    notes = db.execute(select(CrmNote, User.name).join(User, User.id == CrmNote.author_id)
                       .where(CrmNote.customer_id == user.id).order_by(CrmNote.id.desc())).all()
    tasks = db.scalars(select(CrmTask).where(CrmTask.customer_id == user.id)
                       .order_by(CrmTask.done_at.is_not(None), CrmTask.due_on, CrmTask.id))
    return {**row,
            "orders_list": [{"id": o.id, "status": o.status, "created_at": o.created_at.isoformat(),
                             "updated_at": o.updated_at.isoformat()} for o in orders],
            "timeline": sorted(events, key=lambda e: e["at"], reverse=True),
            "interactions": [_interaction_view(i) for i in contacts],
            "notes": [{"id": n.id, "order_id": n.order_id, "body": n.body, "author": author,
                       "created_at": n.created_at.isoformat()} for n, author in notes],
            "tasks": [_task_view(t) for t in tasks]}


def _interaction_view(i: CrmInteraction) -> dict:
    return {"id": i.id, "order_id": i.order_id, "kind": i.kind, "direction": i.direction, "summary": i.summary,
            "occurred_at": i.occurred_at.isoformat()}


class ProfileIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    source: str | None = Field(None, max_length=40)
    tags: list[str] | None = None
    stage_override: Stage | None = None

    @field_validator("tags")
    @classmethod
    def _tags(cls, tags):
        return None if tags is None else crm.clean_tags(tags)


@router.patch("/customers/{customer_id}")
def update_profile(customer_id: int, body: ProfileIn, admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    user = _customer(db, customer_id)
    profile = db.get(CustomerProfile, user.id)
    if profile is None:
        profile = CustomerProfile(user_id=user.id, source="", tags=[], stage_override=None)
        db.add(profile)
    changed = sorted(body.model_fields_set)
    if "source" in body.model_fields_set:
        profile.source = (body.source or "").strip()
    if "tags" in body.model_fields_set:
        profile.tags = body.tags or []
    if "stage_override" in body.model_fields_set:  # an explicit null returns to the stage taken from the orders
        profile.stage_override = body.stage_override
        # Choosing the stage the orders already give is the same as no choice, so later orders still move the customer.
        if profile.stage_override and profile.stage_override == crm.customer_rows(db, None, user.id)[0]["derived_stage"]:
            profile.stage_override = None
    profile.updated_at = now()
    audit(db, admin.id, "crm.profile.update", f"customer:{user.id}", fields=changed)
    db.commit()
    return crm.customer_rows(db, user_id=user.id)[0]


# ---------- manual lead ----------

class LeadIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    name: str = Field(max_length=120)
    phone: str = Field("", max_length=40)
    email: EmailStr | None = None
    source: str = Field("", max_length=40)
    tags: list[str] = []
    note: str = Field("", max_length=2000)

    @field_validator("name", "phone", "source", "note")
    @classmethod
    def _strip(cls, value):
        return value.strip()

    @field_validator("name")
    @classmethod
    def _name(cls, value):
        if not value:
            raise ValueError("name is required")
        return value

    @field_validator("phone")
    @classmethod
    def _phone(cls, value):
        if value and not crm.PHONE.match(value):
            raise ValueError("invalid phone")
        return value

    @field_validator("tags")
    @classmethod
    def _tags(cls, tags):
        return crm.clean_tags(tags)

    @field_validator("email", mode="after")
    @classmethod
    def _email(cls, value):
        return str(value).lower() if value else None


@router.post("/customers", status_code=201)
def create_lead(body: LeadIn, admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    """A person who phoned or walked in. It is a customer account with no password: it cannot sign in, and if the
    person registers later with the same email, that account is taken over and keeps this history."""
    if not body.phone and not body.email:
        raise error(422, "contact_required", "יש להזין טלפון או אימייל")
    if body.email:
        clash = db.scalars(select(User).where(User.email == body.email)).first()
        if clash is not None:
            raise error(409, "duplicate", "כבר קיים לקוח עם האימייל הזה", customer_id=clash.id if clash.role == "customer" else None)
    if body.phone:
        wanted = crm.digits(body.phone)
        for other in db.scalars(select(User).where(User.role == "customer")):
            if other.phone and wanted and crm.digits(other.phone) == wanted:
                raise error(409, "duplicate", "כבר קיים לקוח עם הטלפון הזה", customer_id=other.id)
    user = User(name=body.name, phone=body.phone, role="customer", password_hash=crm.UNUSABLE_PASSWORD,
                email=body.email or f"lead-{secrets.token_hex(8)}{crm.PLACEHOLDER_DOMAIN}")
    db.add(user)
    try:
        db.flush()
    except IntegrityError as exc:  # the same email arrived twice at once
        db.rollback()
        raise error(409, "duplicate", "כבר קיים לקוח עם האימייל הזה") from exc
    db.add(CustomerProfile(user_id=user.id, source=body.source, tags=body.tags, stage_override=None))
    if body.note:
        db.add(CrmNote(customer_id=user.id, author_id=admin.id, body=body.note))
    audit(db, admin.id, "crm.lead.create", f"customer:{user.id}")
    db.commit()
    return crm.customer_rows(db, user_id=user.id)[0]


# ---------- contact log ----------

class InteractionIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    kind: Literal["call", "meeting", "message"]
    direction: Literal["in", "out"] = "out"
    summary: str = Field(max_length=2000)
    occurred_at: datetime | None = None
    order_id: int | None = None
    follow_up_on: date | None = None

    @field_validator("summary")
    @classmethod
    def _summary(cls, value):
        value = value.strip()
        if not value:
            raise ValueError("empty summary")
        return value


@router.post("/customers/{customer_id}/interactions", status_code=201)
def log_interaction(customer_id: int, body: InteractionIn, admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    user = _customer(db, customer_id)
    _own_order(db, user.id, body.order_id)
    when = body.occurred_at or now()
    if when.tzinfo is None:  # a time typed without a zone is Israeli local time
        when = when.replace(tzinfo=crm.local_zone())
    if when > now() + timedelta(minutes=5):
        raise error(422, "future_contact", "אי אפשר לתעד קשר שעוד לא קרה")
    when = when.astimezone(timezone.utc)  # one clock for every stored time, so SQLite and Postgres sort the same way
    item = CrmInteraction(customer_id=user.id, order_id=body.order_id, author_id=admin.id, kind=body.kind,
                          direction=body.direction, summary=body.summary, occurred_at=when)
    db.add(item)
    db.flush()
    task_id = None
    if body.follow_up_on:
        task = CrmTask(customer_id=user.id, order_id=body.order_id, title=("מעקב: " + body.summary)[:200],
                       due_on=body.follow_up_on, created_by=admin.id)
        db.add(task)
        db.flush()
        task_id = task.id
    audit(db, admin.id, "crm.interaction.create", f"customer:{user.id}", interaction_id=item.id)
    db.commit()
    return {**_interaction_view(item), "task_id": task_id}


@router.delete("/interactions/{interaction_id}", status_code=204)
def delete_interaction(interaction_id: int, admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    item = db.get(CrmInteraction, interaction_id)
    if item is None:
        raise error(404, "not_found", "הרישום לא נמצא")
    audit(db, admin.id, "crm.interaction.delete", f"customer:{item.customer_id}", interaction_id=item.id)
    db.delete(item)  # a follow-up task made from it stays: the work is still to be done
    db.commit()
    return Response(status_code=204)


# ---------- notes ----------

class NoteIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    body: str = Field(max_length=2000)
    order_id: int | None = None

    @field_validator("body")
    @classmethod
    def _body(cls, body):
        body = body.strip()
        if not body:
            raise ValueError("empty note")
        return body


@router.post("/customers/{customer_id}/notes", status_code=201)
def add_note(customer_id: int, body: NoteIn, admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    user = _customer(db, customer_id)
    _own_order(db, user.id, body.order_id)
    note = CrmNote(customer_id=user.id, order_id=body.order_id, author_id=admin.id, body=body.body)
    db.add(note)
    db.flush()
    audit(db, admin.id, "crm.note.create", f"customer:{user.id}", note_id=note.id)
    db.commit()
    return {"id": note.id, "order_id": note.order_id, "body": note.body, "author": admin.name,
            "created_at": note.created_at.isoformat()}


@router.delete("/notes/{note_id}", status_code=204)
def delete_note(note_id: int, admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    note = db.get(CrmNote, note_id)
    if note is None:
        raise error(404, "not_found", "ההערה לא נמצאה")
    audit(db, admin.id, "crm.note.delete", f"customer:{note.customer_id}", note_id=note.id)
    db.delete(note)
    db.commit()
    return Response(status_code=204)


# ---------- follow-up tasks ----------

def _task_view(task: CrmTask) -> dict:
    return {"id": task.id, "customer_id": task.customer_id, "order_id": task.order_id, "title": task.title,
            "due_on": task.due_on.isoformat(), "done": task.done_at is not None,
            "overdue": task.done_at is None and task.due_on < crm.today()}


class TaskIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    title: str = Field(max_length=200)
    due_on: date
    order_id: int | None = None

    @field_validator("title")
    @classmethod
    def _title(cls, title):
        title = title.strip()
        if not title:
            raise ValueError("empty title")
        return title


class TaskDoneIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    done: bool


@router.post("/customers/{customer_id}/tasks", status_code=201)
def add_task(customer_id: int, body: TaskIn, admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    user = _customer(db, customer_id)
    _own_order(db, user.id, body.order_id)
    task = CrmTask(customer_id=user.id, order_id=body.order_id, title=body.title, due_on=body.due_on, created_by=admin.id)
    db.add(task)
    db.flush()
    audit(db, admin.id, "crm.task.create", f"customer:{user.id}", task_id=task.id)
    db.commit()
    return _task_view(task)


@router.patch("/tasks/{task_id}")
def set_task_done(task_id: int, body: TaskDoneIn, admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    task = db.get(CrmTask, task_id)
    if task is None:
        raise error(404, "not_found", "המשימה לא נמצאה")
    if body.done and task.done_at is None:
        task.done_at = now()  # marking twice keeps the first time
    elif not body.done:
        task.done_at = None
    audit(db, admin.id, "crm.task.done" if body.done else "crm.task.reopen", f"customer:{task.customer_id}", task_id=task.id)
    db.commit()
    return _task_view(task)


@router.get("/tasks")
def open_tasks(due: Literal["today", "overdue"] | None = None, limit: int = Query(100, ge=1, le=100),
               admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    day = crm.today()
    stmt = select(CrmTask, User.name).join(User, User.id == CrmTask.customer_id).where(CrmTask.done_at.is_(None))
    if due == "today":
        stmt = stmt.where(CrmTask.due_on == day)
    elif due == "overdue":
        stmt = stmt.where(CrmTask.due_on < day)
    total = db.scalar(select(func.count()).select_from(stmt.subquery()))
    rows = db.execute(stmt.order_by(CrmTask.due_on, CrmTask.id).limit(limit)).all()
    return {"total": total, "items": [{**_task_view(t), "customer": name} for t, name in rows]}


# ---------- export ----------

@router.get("/export.csv")
def export(q: str | None = Query(None, max_length=100), stage: Stage | None = None,
           tag: str | None = Query(None, max_length=crm.MAX_TAG_LENGTH), due: Literal["today", "overdue"] | None = None,
           admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    rows = crm.filtered(crm.customer_rows(db, q), stage, tag, due)
    audit(db, admin.id, "crm.export", "customers", rows=len(rows))
    db.commit()
    return Response(crm.export_csv(rows), media_type="text/csv; charset=utf-8",
                    headers={"Content-Disposition": 'attachment; filename="customers.csv"'})
