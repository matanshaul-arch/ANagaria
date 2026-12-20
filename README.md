# הנגריה: AI Wardrobe Sales & Design Platform

Implementation of `wardrobe_ai_prd.md` + `design-specs.md`.

```
backend/   FastAPI · SQLAlchemy (SQLite locally, Supabase Postgres via DATABASE_URL) · Claude agent · tests
frontend/  HTML/CSS/JS · Three.js (CDN import map) · nginx Dockerfile for Railway
```

## Run locally

```bash
cd backend
python -m venv .venv && .venv/Scripts/pip install -r requirements.txt   # macOS/Linux: .venv/bin/pip
APP_ENV=development ADMIN_EMAIL=you@example.com ADMIN_PASSWORD=choose-one .venv/Scripts/python -m uvicorn app.main:app --port 8000

cd ../frontend
python -m http.server 5173          # open http://localhost:5173 (use "localhost", not 127.0.0.1: the sandbox payment redirects there)
```

Noa (the AI agent) needs Claude credentials on the backend: `ant auth login`, or set `ANTHROPIC_API_KEY`.

For a local wall-photo walkthrough without Claude, start the backend with
`WALL_PHOTO_DEMO=true` in development. The photo endpoint returns a clearly
labelled fixed example and never calls Claude in this mode. Disable the flag
to use real vision analysis. The flag is ignored outside development.
Without them, the designer works manually and Noa reports that she is unavailable.

Tests: `cd backend && .venv/Scripts/python -m pytest -q` (domain rules, pricing, permissions, order/revision/payment flow, agent gateway with a fake Claude).

## How it fits together

- **One state, one write path.** Manual edits, the text/voice agent and the carpenter all change a design through
  `PATCH /api/v1/configurations/{id}` → `domain.apply_op()`, with optimistic version checks (409 on stale writes).
- **Server owns rules and prices.** Validation (`domain.validate`) and quotes (`pricing.calculate`) run on the server.
  A missing price rule makes the quote unavailable and blocks submission; it is never shown as 0.
- **Order integrity** (`workflow.py`). A payment link exists only when a professional review and a customer acceptance
  reference the same design version and quote. A revision supersedes old links. Webhooks are HMAC-verified,
  idempotent, and amount/version mismatches are recorded, never marked paid.
- **Agent** (`agent.py`). Claude (`claude-opus-5-5`, server-side refusal fallback) with a fixed tool list that only calls
  the same mutation path. Tool results, not the model, decide whether something changed. Rate limited per IP.
- **Voice** uses the browser's speech recognition/synthesis (he-IL) and the same agent endpoint.

## Railway (D21)

One project, two environments (`development` ← `dev` branch, `production` ← `main`), each with two services:

| Service | Root dir | Config | Required variables |
|---|---|---|---|
| backend | `backend` | `railway.json` (uvicorn, `/health`) | `APP_ENV=production`, `DATABASE_URL`, `SECRET_KEY`, `PAYMENT_WEBHOOK_SECRET`, `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `CORS_ORIGINS`, `PUBLIC_API_URL`, `FRONTEND_URL`, `ANTHROPIC_API_KEY` |
| frontend | `frontend` | `Dockerfile` (nginx) | `API_URL` (backend URL of the same environment) |

The sandbox payment page works only with `APP_ENV=development`; elsewhere it answers 503 until a real provider exists (T06).
`TRUSTED_PROXY_HOPS` (default 1 outside development) sets which `X-Forwarded-For` entry rate limits use; verify it after the first deploy.
`AUTH_RATE_PER_MINUTE` (default 10) limits login and registration per IP.

See `backend/.env.example`. Nothing has been deployed yet.

## Still open (PRD TBDs: placeholders are labeled in the UI, not silently decided)

- **T02/T03/T05:** prices, dimension rules, materials and catalog are *example* values (admin can edit them as versioned rules).
- **T06:** only a built-in **sandbox** payment provider exists; live payments are blocked in code.
- **T01:** voice uses browser speech APIs, not a realtime voice provider.
- **T09:** auth is email + password (scrypt, signed tokens); Supabase Auth not wired.
- **T10:** no email/SMS notifications; customers see revisions and payment links in the portal.
- **T15:** no reject/cancel/refund flow.
- **Not built:** image upload for catalog (Supabase Storage).

## Database migrations and browser tests

Run commands from `backend` with the configured `DATABASE_URL`. An unset `APP_ENV` means production,
so for a local database set `APP_ENV=development`.

```bash
APP_ENV=development python -m app.migrate upgrade
APP_ENV=development python -m app.migrate check
```

A new database is migrated automatically in development. Production runs the
upgrade as a pre-deploy command and checks the revision at startup. Existing
unversioned databases are deliberately rejected. Back up the database first,
verify the target URL, then run `python -m app.migrate adopt` once to compare
the legacy schema with the initial revision and stamp it. Adoption refuses
schema differences. Review any differences with the database owner before
making changes. Run `upgrade` and `check` afterwards. Do not downgrade a live
database without a tested backup.

To create a migration, run `alembic revision --autogenerate -m "description"`
from `backend`, inspect the generated revision and test it on a disposable
database before deployment.

From the repository root, install the backend and browser-test requirements
in the same virtual environment, then run

```bash
pip install -r backend/requirements.txt -r e2e/requirements.txt
python -m playwright install chromium
python e2e/run.py
node --test frontend/tests/*.test.*
```

The browser test starts isolated local services with a temporary SQLite database,
uses synthetic accounts, and exercises the sandbox payment flow. CI runs it
on pull requests to dev and main.

Frontend text is stored in `frontend/js/strings.he.js`. HTML uses
`data-i18n` and `data-i18n-attrs`, and JavaScript uses `he(key)`. Keep keys
stable when editing translations. Server validation messages remain owned by
the API.
