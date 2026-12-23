"""Order lifecycle and payment integrity (PRD §9).

SUBMITTED -> (approve) -> PAYMENT_PENDING -> PAID
SUBMITTED -> (revise)  -> REVISION_PENDING_CUSTOMER -> (accept) -> PAYMENT_PENDING -> PAID

A payment link exists only when a professional approval AND a customer acceptance reference the
same design version and quote. Rejection / cancellation / refund policies are TBD (T15).
"""
import hashlib
import hmac
import json
import secrets

from sqlalchemy import select, tuple_, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from . import settings
from .db import (Configuration, ConfigurationVersion, visible_email, CustomerAcceptance, Order, Payment, PaymentEvent, ProfessionalReview, Quote, User,
                 audit, now)
from .security import error
from .services import quote_view, store_quote

SUBMITTED, REVISION, PAYMENT_PENDING, PAID = "SUBMITTED", "REVISION_PENDING_CUSTOMER", "PAYMENT_PENDING", "PAID"


def lock(db: Session, order: Order) -> None:
    """Take the order's row lock until commit and reread it, so two state changes cannot overwrite each other."""
    db.execute(update(Order).where(Order.id == order.id).values(status=Order.status))
    db.refresh(order)


def submit(db: Session, user: User, conf: Configuration, seen: tuple[int, int | None] | None = None) -> Order:
    if conf.owner_id != user.id:
        raise error(403, "forbidden", "אפשר לשלוח רק עיצוב ששמור אצלכם")
    if conf.locked:
        raise error(409, "already_submitted", "העיצוב כבר נשלח לבדיקה")
    if seen and seen[0] != conf.version:
        raise error(409, "stale_version", "העיצוב השתנה בינתיים. בדקו אותו לפני השליחה.")
    # Claim the design in one statement: two requests at once must not create two orders.
    claimed = db.execute(update(Configuration)
                         .where(Configuration.id == conf.id, Configuration.locked.is_(False),
                                Configuration.version == conf.version)
                         .values(locked=True, saved=True))
    if claimed.rowcount != 1:  # type: ignore[attr-defined]
        db.rollback()
        raise error(409, "already_submitted", "העיצוב כבר נשלח או השתנה בינתיים. רעננו את הדף.")
    quote = store_quote(db, conf.id, conf.version)
    if seen and seen[1] != quote.total:  # submitting accepts the price, so it must be the one on screen
        db.rollback()
        raise error(409, "price_changed", "המחיר התעדכן. בדקו את המחיר החדש ושלחו שוב.")
    order = Order(customer_id=user.id, config_id=conf.id, submitted_version=conf.version,
                  current_version=conf.version, current_quote_id=quote.id, status=SUBMITTED)
    db.add(order)
    db.flush()
    # Submitting is the customer's acceptance of exactly this version and quote.
    db.add(CustomerAcceptance(order_id=order.id, config_version=conf.version, quote_id=quote.id, user_id=user.id))
    audit(db, user.id, "order.submit", f"order:{order.id}", version=conf.version, quote=quote.id)
    db.commit()
    return order


def approve(db: Session, admin: User, order: Order, notes: str) -> Order:
    lock(db, order)
    if order.status != SUBMITTED:
        raise error(409, "bad_state", "אפשר לאשר רק הזמנה שממתינה לבדיקה")
    conf = db.get(Configuration, order.config_id)
    assert conf is not None
    if conf.version != order.current_version:
        raise error(409, "unpublished_changes", "יש שינויים בעיצוב שעוד לא נשלחו ללקוח. שלחו גרסה מתוקנת.")
    db.add(ProfessionalReview(order_id=order.id, config_version=order.current_version, quote_id=order.current_quote_id,
                              reviewer_id=admin.id, outcome="approved", notes=notes))
    order.carpenter_note = notes
    audit(db, admin.id, "order.approve", f"order:{order.id}", version=order.current_version)
    db.flush()
    issue_payment_if_eligible(db, order)
    db.commit()
    return order


def revise(db: Session, admin: User, order: Order, note: str) -> Order:
    lock(db, order)
    if order.status not in (SUBMITTED, REVISION, PAYMENT_PENDING):
        raise error(409, "bad_state", "אי אפשר לתקן הזמנה במצב הזה")
    conf = db.get(Configuration, order.config_id)
    assert conf is not None
    if conf.version == order.current_version:
        raise error(422, "no_changes", "לא בוצעו שינויים בעיצוב מאז הגרסה הקודמת")
    quote = store_quote(db, conf.id, conf.version)
    for p in db.scalars(select(Payment).where(Payment.order_id == order.id, Payment.status == "pending")):
        p.status = "superseded"  # an older link must never pay for a different version
    order.current_version, order.current_quote_id = conf.version, quote.id
    order.status, order.carpenter_note, order.updated_at = REVISION, note, now()
    db.add(ProfessionalReview(order_id=order.id, config_version=conf.version, quote_id=quote.id,
                              reviewer_id=admin.id, outcome="revised", notes=note))
    audit(db, admin.id, "order.revise", f"order:{order.id}", version=conf.version, quote=quote.id)
    db.commit()
    return order


def accept(db: Session, user: User, order: Order, version: int, quote_id: int) -> Order:
    if order.customer_id != user.id:
        raise error(404, "not_found", "ההזמנה לא נמצאה")
    lock(db, order)
    if order.status != REVISION:
        raise error(409, "bad_state", "אין גרסה שממתינה לאישורכם")
    if version != order.current_version or quote_id != order.current_quote_id:
        raise error(409, "stale_offer", "ההצעה התעדכנה. רעננו את הדף לפני האישור.")
    db.add(CustomerAcceptance(order_id=order.id, config_version=version, quote_id=quote_id, user_id=user.id))
    audit(db, user.id, "order.accept", f"order:{order.id}", version=version, quote=quote_id)
    db.flush()
    issue_payment_if_eligible(db, order)
    db.commit()
    return order


def _exists(db: Session, model, order: Order) -> bool:
    return db.scalars(select(model).where(model.order_id == order.id, model.config_version == order.current_version,
                                          model.quote_id == order.current_quote_id)).first() is not None


def issue_payment_if_eligible(db: Session, order: Order) -> Payment | None:
    """Idempotent: returns the pending link for the current version/quote, creating it only when eligible."""
    if order.status == PAID:
        return None
    if not (_exists(db, ProfessionalReview, order) and _exists(db, CustomerAcceptance, order)):
        return None
    pending = db.scalars(select(Payment).where(Payment.order_id == order.id, Payment.quote_id == order.current_quote_id,
                                               Payment.status == "pending")).first()
    if pending:
        return pending
    quote = db.get(Quote, order.current_quote_id)
    assert quote is not None
    ref = "sbx_" + secrets.token_urlsafe(16)
    payment = Payment(order_id=order.id, quote_id=quote.id, config_version=order.current_version, amount=quote.total,
                      currency=quote.currency, provider_ref=ref, status="pending",
                      url=f"{settings.PUBLIC_API_URL}/api/v1/payments/sandbox/{ref}")
    db.add(payment)
    order.status, order.updated_at = PAYMENT_PENDING, now()
    audit(db, None, "payment.link", f"order:{order.id}", ref=ref, amount=quote.total)
    return payment


def sign(body: bytes) -> str:
    return hmac.new(settings.PAYMENT_WEBHOOK_SECRET.encode(), body, hashlib.sha256).hexdigest()


def verify_signature(body: bytes, signature: str | None) -> bool:
    return bool(signature) and hmac.compare_digest(sign(body).encode(), (signature or "").encode())


def process_event(db: Session, body: bytes) -> str:
    """Apply one verified provider event. Duplicates are no-ops; anomalies are recorded, never marked paid."""
    try:
        event = json.loads(body)
        event_id, kind, ref = str(event["id"]), str(event["type"]), str(event["ref"])
        amount, currency = int(event["amount"]), str(event["currency"])
    except (ValueError, KeyError, TypeError) as exc:
        raise error(400, "bad_event", "אירוע תשלום לא תקין") from exc
    if db.scalars(select(PaymentEvent).where(PaymentEvent.event_id == event_id)).first():
        return "duplicate"

    payment = db.scalars(select(Payment).where(Payment.provider_ref == ref)).first()
    order = db.get(Order, payment.order_id) if payment else None
    if order is not None:
        lock(db, order)
        db.refresh(payment)
    if payment is None or order is None:
        result = "unknown_payment"
    elif payment.status != "pending":
        result = f"ignored_{payment.status}"
    elif kind == "payment.failed":
        payment.status, result = "failed", "failed"
    elif kind != "payment.succeeded":
        result = "ignored_type"
    elif (order.status != PAYMENT_PENDING or payment.quote_id != order.current_quote_id
          or amount != payment.amount or currency != payment.currency):
        result = "mismatch"  # route to manual reconciliation
    else:
        payment.status, order.status, order.updated_at, result = "paid", PAID, now(), "paid"

    db.add(PaymentEvent(event_id=event_id, provider_ref=ref, status=kind, result=result))
    audit(db, None, f"payment.event.{result}", f"payment:{ref}", event=event_id)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        return "duplicate"
    return result


def order_view(db: Session, order: Order, admin: bool = False) -> dict:
    return order_views(db, [order], admin)[0]


def order_views(db: Session, orders: list[Order], admin: bool = False) -> list[dict]:
    """The same view for a whole list. A fixed number of queries, however many orders."""
    if not orders:
        return []
    ids, config_ids = [o.id for o in orders], {o.config_id for o in orders}
    wanted = {(o.config_id, v) for o in orders for v in (o.submitted_version, o.current_version)}
    designs = {(v.config_id, v.version): v.data for v in db.scalars(select(ConfigurationVersion).where(
        tuple_(ConfigurationVersion.config_id, ConfigurationVersion.version).in_(wanted)))}
    quotes, first_quote = {}, {}
    for q in db.scalars(select(Quote).where(Quote.config_id.in_(config_ids)).order_by(Quote.id)):
        quotes[q.id] = q
        first_quote.setdefault((q.config_id, q.config_version), q)
    payments = {p.order_id: p for p in db.scalars(select(Payment).where(Payment.order_id.in_(ids)).order_by(Payment.id))}  # newest wins
    people = {u.id: u for u in db.scalars(select(User).where(User.id.in_({o.customer_id for o in orders})))} if admin else {}

    def offer(order: Order, version: int, quote: Quote | None) -> dict:
        if (order.config_id, version) not in designs:
            raise error(404, "not_found", "הגרסה לא נמצאה")
        return {"version": version, "data": designs[order.config_id, version], "quote": quote_view(quote) if quote else None}

    views = []
    for order in orders:
        payment = payments.get(order.id)
        out = {
            "id": order.id, "status": order.status, "config_id": order.config_id,
            "created_at": order.created_at.isoformat(), "carpenter_note": order.carpenter_note,
            "submitted": offer(order, order.submitted_version, first_quote.get((order.config_id, order.submitted_version))),
            "current": offer(order, order.current_version, quotes.get(order.current_quote_id)),
            "payment": {"status": payment.status, "amount": payment.amount, "currency": payment.currency,
                        "url": payment.url if payment.status == "pending" and settings.IS_DEV else None,
                        # Only the development sandbox can take a payment until a provider exists (T06).
                        "online": settings.IS_DEV,
                        "version": payment.config_version} if payment else None,
        }
        if admin:
            customer = people.get(order.customer_id)
            out["customer"] = {"id": customer.id, "name": customer.name, "email": visible_email(customer.email),
                               "phone": customer.phone} if customer else None
        views.append(out)
    return views
