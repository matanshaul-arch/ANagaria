"""FastAPI entry point: `uvicorn app.main:app`."""
import logging
import uuid
from contextlib import asynccontextmanager

from fastapi import FastAPI, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from . import agent, seed, settings
from .routes import admin, configs, crm, orders, public

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
log = logging.getLogger("api")


@asynccontextmanager
async def lifespan(_: FastAPI):
    seed.bootstrap()
    yield


# The interactive API pages are a development tool, not something to publish.
_docs = {} if settings.IS_DEV else {"docs_url": None, "redoc_url": None, "openapi_url": None}
app = FastAPI(title="Wardrobe API", version="1.0", lifespan=lifespan, **_docs)
MAX_BODY_BYTES = 5_000_000  # the largest real request is a wall photo, up to 4 MB of text


@app.middleware("http")
async def body_limit(request: Request, call_next):
    """Refuse a huge request before reading it into memory."""
    length = request.headers.get("content-length")
    if length is None and "transfer-encoding" in request.headers:
        return JSONResponse({"code": "length_required", "message": "בקשה לא תקינה"}, status_code=411)
    if length is not None and not (length.isascii() and length.isdigit() and int(length[:20]) <= MAX_BODY_BYTES):
        return JSONResponse({"code": "too_large", "message": "הבקשה גדולה מדי"}, status_code=413)
    return await call_next(request)


@app.middleware("http")
async def request_id(request: Request, call_next):
    rid = request.headers.get("x-request-id") or uuid.uuid4().hex[:12]
    request.state.rid = rid
    try:
        response = await call_next(request)
    except Exception:
        log.exception("unhandled error rid=%s path=%s", rid, request.url.path)
        response = JSONResponse({"code": "server_error", "message": "שגיאה בשרת. נסו שוב.", "request_id": rid}, status_code=500)
    response.headers["X-Request-ID"] = rid
    return response


# Added last so it is outermost: error responses from the middleware above also get CORS headers.
app.add_middleware(CORSMiddleware, allow_origins=settings.CORS_ORIGINS, allow_credentials=False,
                   allow_methods=["GET", "POST", "PATCH", "PUT", "DELETE"], allow_headers=["Authorization", "Content-Type", "X-Guest-Token"])


@app.exception_handler(HTTPException)
async def http_error(request: Request, exc: HTTPException):
    detail = exc.detail if isinstance(exc.detail, dict) else {"code": "error", "message": str(exc.detail)}
    return JSONResponse({**detail, "request_id": getattr(request.state, "rid", None)}, status_code=exc.status_code)


@app.exception_handler(RequestValidationError)
async def validation_error(request: Request, exc: RequestValidationError):
    fields = [{"field": ".".join(str(p) for p in e["loc"][1:]), "message": e["msg"]} for e in exc.errors()]
    return JSONResponse({"code": "validation_error", "message": "ערכים לא תקינים", "fields": fields,
                         "request_id": getattr(request.state, "rid", None)}, status_code=422)


for router in (public.router, configs.router, orders.router, admin.router, crm.router, agent.router):
    app.include_router(router, prefix="/api/v1")


@app.get("/health")
def health():
    return {"ok": True, "env": settings.APP_ENV}
