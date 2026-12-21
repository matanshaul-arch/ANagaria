"""CRM logic for the carpenter: customer stage, search and CSV safety. Nothing here is shown to customers."""
import csv
import io
import logging
import re
from datetime import date, datetime

from sqlalchemy import case, func, select
from sqlalchemy.orm import Session

from . import workflow
from .db import CustomerProfile, CrmTask, Order, User, now

# Stage codes. The Hebrew names live in the frontend (strings.he.js).
STAGES = ("lead", "review", "waiting_customer", "waiting_payment", "customer", "lost", "dormant")
ORDER_STAGE = {workflow.SUBMITTED: "review", workflow.REVISION: "waiting_customer",
               workflow.PAYMENT_PENDING: "waiting_payment", workflow.PAID: "customer"}
MAX_TAGS, MAX_TAG_LENGTH = 10, 30
log = logging.getLogger(__name__)
PHONE = re.compile(r"^\+?\d[\d ()-]*$")


def today() -> date:
    try:
        from zoneinfo import ZoneInfo
        return datetime.now(ZoneInfo("Asia/Jerusalem")).date()
    except Exception:  # no time zone database on this machine
        log.warning("no Asia/Jerusalem time zone data (install tzdata); task dates use UTC")
        return now().date()


def like_pattern(text: str) -> str:
    """Contains-match where %, _ and \\ are ordinary characters (use with escape="\\")."""
    escaped = text.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
    return f"%{escaped}%"


def clean_tags(tags: list[str]) -> list[str]:
    result: list[str] = []
    for tag in tags:
        tag = " ".join(tag.split())
        if not tag:
            continue
        if len(tag) > MAX_TAG_LENGTH:
            raise ValueError(f"tag longer than {MAX_TAG_LENGTH}")
        if tag not in result:
            result.append(tag)
    if len(result) > MAX_TAGS:
        raise ValueError(f"more than {MAX_TAGS} tags")
    return result


def csv_cell(value):
    """A spreadsheet runs text that starts with = + - @ as a formula, so such cells are made plain text."""
    if isinstance(value, str) and value[:1] in ("=", "+", "-", "@", "\t", "\r"):
        return "'" + value
    return value


def customer_rows(db: Session, q: str | None = None, user_id: int | None = None) -> list[dict]:
    """Customers with their stage and task counts. A fixed number of queries, however many customers."""
    day = today()
    users = select(User).where(User.role == "customer").order_by(User.id.desc())
    if user_id is not None:
        users = users.where(User.id == user_id)
    if q:
        pattern = like_pattern(q)
        users = users.where(User.name.ilike(pattern, escape="\\") | User.email.ilike(pattern, escape="\\")
                            | User.phone.ilike(pattern, escape="\\"))
    people = list(db.scalars(users))

    profiles = {p.user_id: p for p in db.scalars(select(CustomerProfile))}
    counts = dict(db.execute(select(Order.customer_id, func.count()).group_by(Order.customer_id)).all())
    latest = select(Order.customer_id.label("c"), func.max(Order.id).label("m")).group_by(Order.customer_id).subquery()
    status = dict(db.execute(select(Order.customer_id, Order.status).join(latest, Order.id == latest.c.m)).all())
    open_tasks = select(CrmTask.customer_id, func.count(),
                        func.coalesce(func.sum(case((CrmTask.due_on < day, 1), else_=0)), 0),
                        func.coalesce(func.sum(case((CrmTask.due_on == day, 1), else_=0)), 0),
                        func.min(CrmTask.due_on)).where(CrmTask.done_at.is_(None)).group_by(CrmTask.customer_id)
    tasks = {row[0]: row[1:] for row in db.execute(open_tasks).all()}

    rows = []
    for u in people:
        profile = profiles.get(u.id)
        derived = ORDER_STAGE.get(status[u.id], "review") if u.id in status else "lead"
        total, overdue, due_today, next_due = tasks.get(u.id, (0, 0, 0, None))
        rows.append({
            "id": u.id, "name": u.name, "email": u.email, "phone": u.phone, "created_at": u.created_at.isoformat(),
            "orders": counts.get(u.id, 0), "derived_stage": derived,
            "stage_override": profile.stage_override if profile else None,
            "stage": (profile.stage_override if profile and profile.stage_override else derived),
            "source": profile.source if profile else "", "tags": list(profile.tags or []) if profile else [],
            "open_tasks": total, "overdue_tasks": int(overdue), "due_today_tasks": int(due_today),
            "next_due": next_due.isoformat() if next_due else None,
        })
    return rows


def filtered(rows: list[dict], stage: str | None, tag: str | None, due: str | None) -> list[dict]:
    if stage:
        rows = [r for r in rows if r["stage"] == stage]
    if tag:
        rows = [r for r in rows if tag in r["tags"]]
    if due == "overdue":
        rows = [r for r in rows if r["overdue_tasks"]]
    elif due == "today":
        rows = [r for r in rows if r["due_today_tasks"]]
    return rows


EXPORT_COLUMNS = ("id", "name", "email", "phone", "stage", "source", "tags", "orders", "created_at")


# A phone number is digits and punctuation only, so it cannot hold a function call; it stays as typed.
def export_csv(rows: list[dict]) -> bytes:
    """UTF-8 with a byte order mark so Excel reads Hebrew. No notes and no password data."""
    out = io.StringIO()
    writer = csv.writer(out)
    writer.writerow(EXPORT_COLUMNS)
    for r in rows:
        writer.writerow([r[c] if c == "phone" and PHONE.match(r[c]) else csv_cell("; ".join(r["tags"]) if c == "tags" else r[c])
                         for c in EXPORT_COLUMNS])
    return ("\ufeff" + out.getvalue()).encode("utf-8")
