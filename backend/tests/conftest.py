import os
import tempfile

_db = os.path.join(tempfile.mkdtemp(), "test.db")
os.environ.update(DATABASE_URL=f"sqlite:///{_db}", APP_ENV="development", ADMIN_EMAIL="admin@example.com",
                  ADMIN_PASSWORD="admin-pass-123", AI_RATE_PER_MINUTE="1000", AUTH_RATE_PER_MINUTE="1000",
                  DESIGN_RATE_PER_MINUTE="1000")

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from app.main import app  # noqa: E402


@pytest.fixture(scope="session")
def client():
    with TestClient(app) as c:
        yield c


def auth(token: str) -> dict:
    return {"Authorization": f"Bearer {token}"}


@pytest.fixture(scope="session")
def admin_headers(client):
    r = client.post("/api/v1/auth/login", json={"email": "admin@example.com", "password": "admin-pass-123"})
    return auth(r.json()["token"])


_n = iter(range(10_000))


@pytest.fixture
def customer(client):
    i = next(_n)
    r = client.post("/api/v1/auth/register", json={"name": f"לקוח {i}", "email": f"c{i}@example.com",
                                                   "phone": "050-0000000", "password": "secret-pass"})
    return auth(r.json()["token"])
