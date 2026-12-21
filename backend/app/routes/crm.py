"""CRM for the carpenter (admin only): customer cards, notes, follow-up tasks, search and export."""
from datetime import date
from typing import Literal

from fastapi import APIRouter, Depends, Query, Response
from pydantic import BaseModel, ConfigDict, Field, field_validator
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from .. import crm
from ..db import (CrmNote, CrmTask, CustomerAcceptance, CustomerProfile, Order, Payment, PaymentEvent,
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
    notes = db.execute(select(CrmNote, User.name).join(User, User.id == CrmNote.author_id)
                       .where(CrmNote.customer_id == user.id).order_by(CrmNote.id.desc())).all()
    tasks = db.scalars(select(CrmTask).where(CrmTask.customer_id == user.id)
                       .order_by(CrmTask.done_at.is_not(None), CrmTask.due_on, CrmTask.id))
    return {**row,
            "orders_list": [{"id": o.id, "status": o.status, "created_at": o.created_at.isoformat(),
                             "updated_at": o.updated_at.isoformat()} for o in orders],
            "timeline": sorted(events, key=lambda e: e["at"], reverse=True),
            "notes": [{"id": n.id, "order_id": n.order_id, "body": n.body, "author": author,
                       "created_at": n.created_at.isoformat()} for n, author in notes],
            "tasks": [_task_view(t) for t in tasks]}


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
