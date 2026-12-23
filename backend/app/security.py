"""Password hashing, signed bearer tokens, auth dependencies and a small rate limiter."""
import base64
import hashlib
import hmac
import secrets
import time
from collections import defaultdict, deque

from fastapi import Depends, Header, HTTPException, Request
from sqlalchemy.orm import Session

from . import settings
from .db import User, get_db


def hash_password(password: str) -> str:
    salt = secrets.token_bytes(16)
    digest = hashlib.scrypt(password.encode(), salt=salt, n=2**14, r=8, p=1)
    return f"scrypt${salt.hex()}${digest.hex()}"


def verify_password(password: str, stored: str) -> bool:
    try:
        _, salt, digest = stored.split("$")
    except ValueError:
        return False
    candidate = hashlib.scrypt(password.encode(), salt=bytes.fromhex(salt), n=2**14, r=8, p=1)
    return hmac.compare_digest(candidate.hex(), digest)


def _sign(payload: str) -> str:
    mac = hmac.new(settings.SECRET_KEY.encode(), payload.encode(), hashlib.sha256).digest()
    return base64.urlsafe_b64encode(mac).decode().rstrip("=")


def make_token(user: User) -> str:
    """Signed together with the password hash, so changing the password ends every earlier login."""
    payload = f"{user.id}.{int(time.time()) + settings.TOKEN_TTL_SECONDS}"
    return f"{payload}.{_sign(f'{payload}.{user.password_hash}')}"


def read_token(token: str, db: Session) -> User | None:
    parts = token.split(".")
    # Lengths are bounded first: this runs before the signature check, on whatever a stranger sent.
    if len(parts) != 3 or not all(p.isascii() and p.isdigit() and len(p) <= 12 for p in parts[:2]) \
            or int(parts[0]) >= 2**31 or int(parts[1]) < time.time():
        return None
    user = db.get(User, int(parts[0]))
    if user is None or not hmac.compare_digest(parts[2].encode(), _sign(f"{parts[0]}.{parts[1]}.{user.password_hash}").encode()):
        return None
    return user


def make_share_token(config_id: str, version: int, expires: int) -> str:
    """A separate, purpose-bound credential for one read-only design version."""
    payload = f"share1.{config_id}.{version}.{expires}"
    return f"{payload}.{_sign('design-share:' + payload)}"


def read_share_token(token: str) -> tuple[str, int, int] | None:
    if len(token) > 256 or not token.isascii():
        return None
    parts = token.split(".")
    if len(parts) != 5:
        return None
    purpose, config_id, version, expires, sig = parts
    if purpose != "share1" or not config_id or not version.isascii() or not version.isdigit() or not expires.isascii() or not expires.isdigit():
        return None
    payload = ".".join(parts[:4])
    if not hmac.compare_digest(sig, _sign("design-share:" + payload)) or int(expires) <= time.time():
        return None
    return config_id, int(version), int(expires)


def error(status: int, code: str, message: str, **extra) -> HTTPException:
    return HTTPException(status_code=status, detail={"code": code, "message": message, **extra})


def optional_user(authorization: str | None = Header(default=None), db: Session = Depends(get_db)) -> User | None:
    if not authorization or not authorization.startswith("Bearer "):
        return None
    user = read_token(authorization[7:], db)
    if user is None:  # say so, instead of treating an expired login as a stranger ("not found")
        raise error(401, "session_expired", "ההתחברות פגה. התחברו שוב.")
    return user


def require_user(user: User | None = Depends(optional_user)) -> User:
    if user is None:
        raise error(401, "auth_required", "נדרשת התחברות")
    return user


def require_admin(user: User = Depends(require_user)) -> User:
    if user.role != "admin":
        raise error(403, "forbidden", "אין הרשאה")
    return user


class RateLimiter:
    # shortcut: in-process memory, per instance; move to a shared store if the backend scales out
    MAX_KEYS = 10_000

    def __init__(self, per_minute: int):
        self.per_minute = per_minute
        self.hits: dict[str, deque] = defaultdict(deque)

    def check(self, key: str) -> None:
        now = time.monotonic()
        if len(self.hits) > self.MAX_KEYS:  # forget addresses that stopped calling, so memory does not grow forever
            for old in [k for k, calls in self.hits.items() if not calls or now - calls[-1] > 60]:
                del self.hits[old]
        q = self.hits[key]
        while q and now - q[0] > 60:
            q.popleft()
        if len(q) >= self.per_minute:
            raise error(429, "rate_limited", "יותר מדי בקשות. נסו שוב בעוד דקה.")
        q.append(now)


_ai_calls: dict[str, deque] = defaultdict(deque)  # shortcut: per instance, like RateLimiter


def limit_ai_daily(request: Request, user: User | None) -> None:
    """Ceiling on paid model calls per 24 hours, per address and in total. Call it only right before the model."""
    if user is not None and user.role == "admin":
        return
    now = time.monotonic()
    buckets = [(_ai_calls["ip:" + client_ip(request)], settings.AI_DAILY_PER_IP), (_ai_calls["all"], settings.AI_DAILY_LIMIT)]
    for calls, ceiling in buckets:
        while calls and now - calls[0] > 86400:
            calls.popleft()
        if len(calls) >= ceiling:
            raise error(429, "ai_daily_limit", "נועה הגיעה למכסה היומית. אפשר להמשיך לעצב ידנית.")
    for calls, _ in buckets:
        calls.append(now)


def limit_ai(limiter: RateLimiter, request: Request, user: User | None) -> None:
    """Per IP, and also per account, so that new accounts do not buy a new quota."""
    limiter.check(client_ip(request))
    if user:
        limiter.check(f"user:{user.id}")


def client_ip(request: Request) -> str:
    # Only the entries our own proxies appended (counted from the right) can be trusted.
    hops = settings.TRUSTED_PROXY_HOPS
    forwarded = [part.strip() for part in ",".join(request.headers.getlist("x-forwarded-for")).split(",") if part.strip()]
    if hops and len(forwarded) >= hops:
        return forwarded[-hops]
    return request.client.host if request.client else "unknown"
