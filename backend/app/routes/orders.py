"""Customer orders and payments (sandbox provider only; live provider is TBD, T06)."""
import html
import json
import secrets

from fastapi import APIRouter, Depends, Form, Header, Request
from fastapi.responses import HTMLResponse, RedirectResponse
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import settings, workflow
from ..db import Order, Payment, User, get_db
from ..security import error, require_user

router = APIRouter()


def _own_order(db: Session, order_id: int, user: User) -> Order:
    order = db.get(Order, order_id)
    if order is None or order.customer_id != user.id:
        raise error(404, "not_found", "ההזמנה לא נמצאה")
    return order


@router.get("/orders")
def my_orders(user: User = Depends(require_user), db: Session = Depends(get_db)):
    orders = db.scalars(select(Order).where(Order.customer_id == user.id).order_by(Order.id.desc()))
    return [workflow.order_view(db, o) for o in orders]


@router.get("/orders/{order_id}")
def get_order(order_id: int, user: User = Depends(require_user), db: Session = Depends(get_db)):
    return workflow.order_view(db, _own_order(db, order_id, user))


class AcceptIn(BaseModel):
    version: int = Field(ge=1)
    quote_id: int = Field(ge=1)


@router.post("/orders/{order_id}/accept")
def accept(order_id: int, body: AcceptIn, user: User = Depends(require_user), db: Session = Depends(get_db)):
    order = workflow.accept(db, user, _own_order(db, order_id, user), body.version, body.quote_id)
    return workflow.order_view(db, order)


@router.post("/orders/{order_id}/payment-link")
def payment_link(order_id: int, user: User = Depends(require_user), db: Session = Depends(get_db)):
    """Idempotent: returns the eligible link, or re-issues one after a failed attempt."""
    order = _own_order(db, order_id, user)
    development_only()
    workflow.lock(db, order)
    if order.status != workflow.PAYMENT_PENDING:
        raise error(409, "not_eligible", "התשלום יתאפשר רק אחרי אישור הנגר ואישורכם")
    payment = workflow.issue_payment_if_eligible(db, order)
    db.commit()
    if payment is None:
        raise error(409, "not_eligible", "התשלום יתאפשר רק אחרי אישור הנגר ואישורכם")
    return {"url": payment.url, "amount": payment.amount, "currency": payment.currency}


@router.post("/payments/webhook")
async def webhook(request: Request, x_signature: str | None = Header(default=None), db: Session = Depends(get_db)):
    body = await request.body()
    if not workflow.verify_signature(body, x_signature):
        raise error(401, "bad_signature", "invalid signature")
    return {"result": workflow.process_event(db, body)}


# ---------- sandbox provider (stands in for a hosted payment page) ----------

def development_only() -> None:
    """The sandbox marks an order paid without charging anyone, so it never runs outside development."""
    if not settings.IS_DEV:
        raise error(503, "payments_unavailable", "תשלום מקוון עדיין לא זמין. הנגרייה תיצור אתכם קשר.")


@router.get("/payments/sandbox/{ref}", response_class=HTMLResponse, dependencies=[Depends(development_only)])
def sandbox_page(ref: str, db: Session = Depends(get_db)):
    payment = db.scalars(select(Payment).where(Payment.provider_ref == ref)).first()
    if payment is None:
        raise error(404, "not_found", "not found")
    status = html.escape(payment.status)
    return f"""<!doctype html><html lang="he" dir="rtl"><head><meta charset="utf-8"><title>תשלום – סביבת בדיקה</title>
<style>body{{font-family:Heebo,Arial,sans-serif;max-width:460px;margin:60px auto;padding:0 20px;color:#1f1d1a}}
button{{min-height:44px;padding:0 18px;border-radius:6px;font:inherit;cursor:pointer}}.p{{background:#2f5d50;color:#fff;border:0}}
.f{{background:none;border:1px solid #1f1d1a}}.b{{background:#fdecea;color:#b8322a;padding:10px;border-radius:8px}}</style></head>
<body><p class="b">סביבת בדיקה בלבד. לא מתבצע חיוב אמיתי.</p><h1>תשלום להזמנה {payment.order_id}</h1>
<p>סכום: <strong>{payment.amount:,} {html.escape(payment.currency)}</strong> · גרסה {payment.config_version} · מצב: {status}</p>
<form method="post" action="{html.escape(ref)}/complete" style="display:flex;gap:10px">
<button class="p" name="outcome" value="succeeded">תשלום מוצלח</button>
<button class="f" name="outcome" value="failed">תשלום שנכשל</button></form></body></html>"""


@router.post("/payments/sandbox/{ref}/complete", dependencies=[Depends(development_only)])
def sandbox_complete(ref: str, outcome: str = Form(...), db: Session = Depends(get_db)):
    payment = db.scalars(select(Payment).where(Payment.provider_ref == ref)).first()
    if payment is None or outcome not in ("succeeded", "failed"):
        raise error(404, "not_found", "not found")
    body = json.dumps({"id": "evt_" + secrets.token_urlsafe(12), "type": f"payment.{outcome}", "ref": ref,
                       "amount": payment.amount, "currency": payment.currency}).encode()
    # Same verified path a real provider webhook takes.
    if not workflow.verify_signature(body, workflow.sign(body)):
        raise error(500, "sign_error", "signature error")
    workflow.process_event(db, body)
    return RedirectResponse(f"{settings.FRONTEND_URL}/account.html?order={payment.order_id}", status_code=303)
