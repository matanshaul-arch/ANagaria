"""CRM logic for the carpenter: customer stage, search and CSV safety. Nothing here is shown to customers."""
import csv
import io
import logging
import re
from datetime import date, datetime, timedelta, timezone

from sqlalchemy import case, func, select
from sqlalchemy.orm import Session

from . import workflow
from .db import (PLACEHOLDER_DOMAIN, UNUSABLE_PASSWORD, CrmInteraction, CustomerProfile, CrmTask, Order, Payment, User,  # noqa: F401
                 now, visible_email)

# Stage codes. The Hebrew names live in the frontend (strings.he.js).
STAGES = ("lead", "review", "waiting_customer", "waiting_payment", "customer", "lost", "dormant")
ORDER_STAGE = {workflow.SUBMITTED: "review", workflow.REVISION: "waiting_customer",
               workflow.PAYMENT_PENDING: "waiting_payment", workflow.PAID: "customer"}
MAX_TAGS, MAX_TAG_LENGTH = 10, 30
log = logging.getLogger(__name__)
PHONE = re.compile(r"^\+?\d[\d ()-]*$")


def local_zone():
    try:
        from zoneinfo import ZoneInfo
        return ZoneInfo("Asia/Jerusalem")
    except Exception:  # no time zone database on this machine
        log.warning("no Asia/Jerusalem time zone data (install tzdata); dates use UTC")
        return timezone.utc


def digits(phone: str) -> str:
    """The last nine digits, so 050-1234567 and +972 50 123 4567 are the same number."""
    return re.sub(r"\D", "", phone)[-9:]


def today() -> date:
    return datetime.now(local_zone()).date()


def local_date(stamp: datetime) -> date:
    """The Israeli calendar date of a stored time. SQLite returns naive UTC, Postgres returns aware values."""
    if stamp.tzinfo is None:
        stamp = stamp.replace(tzinfo=timezone.utc)
    return stamp.astimezone(local_zone()).date()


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
        users = users.where(User.name.ilike(pattern, escape="\\")
                            | (User.email.ilike(pattern, escape="\\") & ~User.email.like(f"%{PLACEHOLDER_DOMAIN}"))
                            | User.phone.ilike(pattern, escape="\\"))
    people = list(db.scalars(users))

    def only(stmt, column):  # one card must not read every customer's data
        return stmt if user_id is None else stmt.where(column == user_id)

    profiles = {p.user_id: p for p in db.scalars(only(select(CustomerProfile), CustomerProfile.user_id))}
    counts = dict(db.execute(only(select(Order.customer_id, func.count()), Order.customer_id).group_by(Order.customer_id)).all())
    latest = only(select(Order.customer_id.label("c"), func.max(Order.id).label("m")), Order.customer_id).group_by(Order.customer_id).subquery()
    status = dict(db.execute(select(Order.customer_id, Order.status).join(latest, Order.id == latest.c.m)).all())
    open_tasks = select(CrmTask.customer_id, func.count(),
                        func.coalesce(func.sum(case((CrmTask.due_on < day, 1), else_=0)), 0),
                        func.coalesce(func.sum(case((CrmTask.due_on == day, 1), else_=0)), 0),
                        func.min(CrmTask.due_on)).where(CrmTask.done_at.is_(None)).group_by(CrmTask.customer_id)
    tasks = {row[0]: row[1:] for row in db.execute(only(open_tasks, CrmTask.customer_id)).all()}
    contact = dict(db.execute(only(select(CrmInteraction.customer_id, func.max(CrmInteraction.occurred_at)), CrmInteraction.customer_id)
                              .group_by(CrmInteraction.customer_id)).all())

    rows = []
    for u in people:
        profile = profiles.get(u.id)
        derived = ORDER_STAGE.get(status[u.id], "review") if u.id in status else "lead"
        total, overdue, due_today, next_due = tasks.get(u.id, (0, 0, 0, None))
        rows.append({
            "id": u.id, "name": u.name, "email": visible_email(u.email), "phone": u.phone,
            "last_contact": contact[u.id].isoformat() if u.id in contact else None, "created_at": u.created_at.isoformat(),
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


def conversion(paying_customers: int, customers_with_orders: int) -> float | None:
    """Share of customers who ordered and then paid. Empty (None) when nobody has ordered yet."""
    return round(paying_customers / customers_with_orders, 3) if customers_with_orders else None


def board(rows: list[dict], per_stage: int) -> list[dict]:
    """One column per stage: the real count and the first per_stage customers."""
    columns = []
    for stage in STAGES:
        mine = [r for r in rows if r["stage"] == stage]
        columns.append({"stage": stage, "total": len(mine), "items": mine[:per_stage]})
    return columns


WEEKS = 8


def overview(db: Session, rows: list[dict]) -> dict:
    """Numbers for the reports screen. Revenue counts paid payments only, in whole shekels like the quotes."""
    day = today()
    first_week = day - timedelta(days=(day.weekday() + 1) % 7 + 7 * (WEEKS - 1))  # weeks start on Sunday
    weeks = [{"week_start": (first_week + timedelta(days=7 * i)).isoformat(), "customers": 0, "orders": 0} for i in range(WEEKS)]

    def bucket(stamp):
        index = (local_date(stamp) - first_week).days // 7
        return weeks[index] if 0 <= index < WEEKS else None

    since = datetime.combine(first_week - timedelta(days=1), datetime.min.time())  # a day of slack; bucket() decides
    for stamp in db.scalars(select(User.created_at).where(User.role == "customer", User.created_at >= since)):
        if (week := bucket(stamp)):
            week["customers"] += 1
    for stamp in db.scalars(select(Order.created_at).join(User, User.id == Order.customer_id).where(
            User.role == "customer", Order.created_at >= since)):
        if (week := bucket(stamp)):
            week["orders"] += 1

    revenue, paid_orders = db.execute(select(func.coalesce(func.sum(Payment.amount), 0), func.count(func.distinct(Payment.order_id)))
                                      .select_from(Payment).join(Order, Order.id == Payment.order_id)
                                      .join(User, User.id == Order.customer_id).where(Payment.status == "paid", User.role == "customer")).one()
    paying = db.scalar(select(func.count(func.distinct(Order.customer_id))).join(Payment, Payment.order_id == Order.id)
                       .join(User, User.id == Order.customer_id).where(Payment.status == "paid", User.role == "customer"))
    open_offers = db.scalar(select(func.count()).select_from(Order).join(User, User.id == Order.customer_id).where(User.role == "customer", Order.status.in_(
        (workflow.SUBMITTED, workflow.REVISION, workflow.PAYMENT_PENDING))))
    by_stage = {stage: 0 for stage in STAGES}
    for r in rows:
        by_stage[r["stage"]] += 1
    return {
        "customers": len(rows), "open_offers": open_offers, "paid_orders": paid_orders, "revenue": int(revenue),
        "conversion": conversion(paying, sum(1 for r in rows if r["orders"])),
        "overdue_tasks": sum(r["overdue_tasks"] for r in rows), "due_today_tasks": sum(r["due_today_tasks"] for r in rows),
        "by_stage": by_stage, "weeks": weeks,
    }
