"""Environment configuration. Every secret comes from the environment, never from code."""
import os
import secrets


def _env(name: str, default: str = "") -> str:
    return os.environ.get(name) or default


# Unset means production: a deployment that forgets this must not open development shortcuts.
APP_ENV = _env("APP_ENV", "production")
IS_DEV = APP_ENV == "development"

DATABASE_URL = _env("DATABASE_URL", "sqlite:///./dev.db")
if DATABASE_URL.startswith("postgres://") or DATABASE_URL.startswith("postgresql://"):
    # Supabase hands out plain postgres URLs; SQLAlchemy needs the driver name.
    DATABASE_URL = "postgresql+psycopg://" + DATABASE_URL.split("://", 1)[1]

SECRET_KEY = _env("SECRET_KEY")
if not SECRET_KEY:
    if not IS_DEV:
        raise RuntimeError("SECRET_KEY must be set outside development (for a local run set APP_ENV=development)")
    SECRET_KEY = secrets.token_hex(32)  # dev only: tokens reset on restart

TOKEN_TTL_SECONDS = int(_env("TOKEN_TTL_SECONDS", str(7 * 24 * 3600)))

CORS_ORIGINS = [o.strip() for o in _env("CORS_ORIGINS", "http://localhost:5173,http://127.0.0.1:5173").split(",") if o.strip()]
PUBLIC_API_URL = _env("PUBLIC_API_URL", "http://localhost:8000").rstrip("/")
FRONTEND_URL = _env("FRONTEND_URL", "http://localhost:5173").rstrip("/")

ADMIN_EMAIL = _env("ADMIN_EMAIL")
ADMIN_PASSWORD = _env("ADMIN_PASSWORD")

AI_MODEL = _env("AI_MODEL", "claude-opus-5-5")
AI_EFFORT = _env("AI_EFFORT", "medium")
AI_ENABLED = _env("AI_ENABLED", "true") == "true"
WALL_PHOTO_DEMO = IS_DEV and _env("WALL_PHOTO_DEMO", "false") == "true"
AI_MAX_TOOL_ROUNDS = int(_env("AI_MAX_TOOL_ROUNDS", "6"))
# Requests per minute per client IP on the agent endpoint. Real quota is TBD (T16).
AI_RATE_PER_MINUTE = int(_env("AI_RATE_PER_MINUTE", "12"))
AI_DAILY_LIMIT = int(_env("AI_DAILY_LIMIT", "500"))  # example value: set by budget
AI_DAILY_PER_IP = int(_env("AI_DAILY_PER_IP", "50"))  # example value

# Login and registration attempts per minute per client IP.
AUTH_RATE_PER_MINUTE = int(_env("AUTH_RATE_PER_MINUTE", "10"))
# New designs per minute per client IP: each one is a stored row, and guests can create them.
DESIGN_RATE_PER_MINUTE = int(_env("DESIGN_RATE_PER_MINUTE", "30"))
# Proxies in front of the app that append to X-Forwarded-For. 0 means this app does not read the header itself (uvicorn still applies it from 127.0.0.1).
TRUSTED_PROXY_HOPS = int(_env("TRUSTED_PROXY_HOPS", "0" if IS_DEV else "1"))

# Payment provider is TBD (T06): only the built-in sandbox exists. Live payments are blocked.
PAYMENT_MODE = _env("PAYMENT_MODE", "sandbox")
PAYMENT_WEBHOOK_SECRET = _env("PAYMENT_WEBHOOK_SECRET")
if not PAYMENT_WEBHOOK_SECRET:
    if not IS_DEV:
        raise RuntimeError("PAYMENT_WEBHOOK_SECRET must be set outside development")
    PAYMENT_WEBHOOK_SECRET = secrets.token_hex(32)
if PAYMENT_MODE != "sandbox":
    raise RuntimeError("Only PAYMENT_MODE=sandbox is implemented; live provider is TBD (T06)")
