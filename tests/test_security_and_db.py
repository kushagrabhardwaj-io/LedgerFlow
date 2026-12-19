"""Security, SQLite persistence, auth, CSRF, IDOR, and OAuth integration tests."""

from __future__ import annotations

import csv
import io
import os
import sqlite3
import zipfile
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from backend import database
from backend.ingestion import ingest_file_bytes
from backend.main import api_rate_limiter, app, auth_rate_limiter
from backend.security import SlidingWindowRateLimiter


@pytest.fixture()
def isolated_client(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> TestClient:
    """Create a TestClient backed by an isolated temporary SQLite database."""
    db_file = tmp_path / "test_ledgerflow.db"
    monkeypatch.setenv("LEDGERFLOW_DB_PATH", str(db_file))
    monkeypatch.setenv("LEDGERFLOW_SKIP_DOTENV", "1")
    monkeypatch.delenv("GOOGLE_CLIENT_ID", raising=False)
    monkeypatch.delenv("GOOGLE_CLIENT_SECRET", raising=False)
    monkeypatch.delenv("SMTP_HOST", raising=False)
    monkeypatch.delenv("SMTP_USER", raising=False)
    monkeypatch.delenv("SMTP_PASS", raising=False)
    captured_codes: dict[str, str] = {}
    orig_store = database.store_verification_code

    def spy_store(user_id: str, code: str) -> None:
        captured_codes[user_id] = code
        orig_store(user_id, code)

    monkeypatch.setattr(database, "store_verification_code", spy_store)
    auth_rate_limiter.reset()
    api_rate_limiter.reset()
    database.init_db()
    with TestClient(app) as test_client:
        test_client.captured_codes = captured_codes  # type: ignore[attr-defined]
        yield test_client


def _signup_and_verify(
    client: TestClient, name: str, email: str, password: str = "StrongPass!99"
) -> str:
    """Register, verify email code, and return the active CSRF token."""
    signup_resp = client.post(
        "/api/auth/signup",
        json={
            "name": name,
            "email": email,
            "password": password,
            "accepted_terms": True,
        },
    )
    assert signup_resp.status_code == 200
    signup_data = signup_resp.json()
    assert signup_data["status"] == "verification_required"
    assert signup_data["delivery_mode"] == "smtp_unconfigured"
    assert "local_verification_code" not in signup_data
    assert "local_outbox_message" not in signup_data
    user_row = database.get_user_by_email(email)
    assert user_row is not None
    code = client.captured_codes[user_row["id"]]  # type: ignore[attr-defined]
    assert len(code) == 6
    assert code not in signup_resp.text

    verify_resp = client.post(
        "/api/auth/verify",
        json={"email": email, "code": code},
    )
    assert verify_resp.status_code == 200
    verify_data = verify_resp.json()
    assert verify_data["authenticated"] is True
    assert verify_data["user"]["email"] == email.lower()
    assert "password_hash" not in verify_data["user"]
    return verify_data["csrf_token"]


def test_signup_requires_terms_and_strong_password(isolated_client: TestClient) -> None:
    """Reject missing Terms acceptance and weak passwords."""
    no_terms = isolated_client.post(
        "/api/auth/signup",
        json={
            "name": "Test User",
            "email": "terms@example.com",
            "password": "StrongPass!99",
            "accepted_terms": False,
        },
    )
    assert no_terms.status_code == 400
    assert "Terms of Service" in no_terms.json()["detail"]

    weak_pw = isolated_client.post(
        "/api/auth/signup",
        json={
            "name": "Test User",
            "email": "weak@example.com",
            "password": "password123",
            "accepted_terms": True,
        },
    )
    assert weak_pw.status_code == 400


def test_email_verification_and_login_lockout(isolated_client: TestClient) -> None:
    """Verify salted scrypt storage, unverified block, and 5-attempt lockout."""
    resp = isolated_client.post(
        "/api/auth/signup",
        json={
            "name": "Alice Security",
            "email": "alice@example.com",
            "password": "Vault!Pass2026",
            "accepted_terms": True,
        },
    )
    assert resp.status_code == 200
    assert "local_verification_code" not in resp.json()
    assert "local_outbox_message" not in resp.json()

    # Unverified login must be blocked
    unverified_login = isolated_client.post(
        "/api/auth/login",
        json={"email": "alice@example.com", "password": "Vault!Pass2026"},
    )
    assert unverified_login.status_code == 403
    assert unverified_login.json()["code"] == "EMAIL_UNVERIFIED"

    # Stored password must be scrypt hashed, never plaintext
    user_row = database.get_user_by_email("alice@example.com")
    assert user_row is not None
    assert user_row["password_hash"].startswith("scrypt$")
    assert "Vault!Pass2026" not in user_row["password_hash"]
    code = isolated_client.captured_codes[user_row["id"]]  # type: ignore[attr-defined]
    assert code not in resp.text

    # Verify email and check cookie flags
    verify_resp = isolated_client.post(
        "/api/auth/verify",
        json={"email": "alice@example.com", "code": code},
    )
    assert verify_resp.status_code == 200
    set_cookie = verify_resp.headers.get("set-cookie", "").lower()
    assert "httponly" in set_cookie
    assert "samesite=lax" in set_cookie
    csrf = verify_resp.json()["csrf_token"]

    # Logout & verify brute-force lockout after 5 wrong passwords
    assert (
        isolated_client.post("/api/auth/logout", headers={"X-CSRF-Token": csrf}).status_code
        == 200
    )
    for _ in range(5):
        bad = isolated_client.post(
            "/api/auth/login",
            json={"email": "alice@example.com", "password": "Wrong!Pass1"},
        )
        assert bad.status_code == 401

    locked = isolated_client.post(
        "/api/auth/login",
        json={"email": "alice@example.com", "password": "Vault!Pass2026"},
    )
    assert locked.status_code == 429


def test_user_ledger_persistence_csrf_and_idor_protection(
    isolated_client: TestClient,
) -> None:
    """Verify SQLite persistence per user, CSRF enforcement, and cross-user IDOR isolation."""
    csrf_a = _signup_and_verify(isolated_client, "User A", "usera@example.com")

    # CSRF missing must return 403
    no_csrf = isolated_client.post(
        "/api/ledger/transactions",
        json={
            "id": "tx-user-a-1",
            "date": "2026-09-01",
            "description": "User A Private Entry",
            "category": "Consulting",
            "channel": "Direct",
            "type": "sale",
            "currency": "INR",
            "amount": 7500.0,
        },
    )
    assert no_csrf.status_code == 403

    # Valid CSRF persists to SQLite
    add_ok = isolated_client.post(
        "/api/ledger/transactions",
        headers={"X-CSRF-Token": csrf_a},
        json={
            "id": "tx-user-a-1",
            "date": "2026-09-01",
            "description": "User A Private Entry",
            "category": "Consulting",
            "channel": "Direct",
            "type": "sale",
            "currency": "INR",
            "amount": 7500.0,
        },
    )
    assert add_ok.status_code == 200
    assert add_ok.json()["total_filtered"] == 1

    # Logout and register User B in a separate session
    isolated_client.post("/api/auth/logout", headers={"X-CSRF-Token": csrf_a})
    csrf_b = _signup_and_verify(isolated_client, "User B", "userb@example.com")

    # User B must see 0 of User A's transactions
    ledger_b = isolated_client.get("/api/ledger")
    assert ledger_b.status_code == 200
    assert ledger_b.json()["valid_count"] == 0

    # User B cannot delete User A's transaction (IDOR prevention)
    idor_delete = isolated_client.delete(
        "/api/ledger/transactions/tx-user-a-1",
        headers={"X-CSRF-Token": csrf_b},
    )
    assert idor_delete.status_code == 404

    # Log back in as User A and verify data survived in SQLite
    isolated_client.post("/api/auth/logout", headers={"X-CSRF-Token": csrf_b})
    login_a = isolated_client.post(
        "/api/auth/login",
        json={"email": "usera@example.com", "password": "StrongPass!99"},
    )
    assert login_a.status_code == 200
    ledger_a = isolated_client.get("/api/ledger")
    assert ledger_a.status_code == 200
    assert ledger_a.json()["valid_count"] == 1
    assert ledger_a.json()["analysis"]["transactions"][0]["currency"] == "INR"


def test_security_headers_csv_injection_and_google_oauth_config(
    isolated_client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Verify HTTP security headers, CSV formula escaping, and OAuth PKCE redirect."""
    me_resp = isolated_client.get("/api/auth/me")
    assert me_resp.headers["x-content-type-options"] == "nosniff"
    assert me_resp.headers["x-frame-options"] == "DENY"
    assert "default-src 'self'" in me_resp.headers["content-security-policy"]
    assert me_resp.headers["cache-control"] == "no-store"

    # CSV formula injection neutralization
    export_resp = isolated_client.post(
        "/api/export",
        json={
            "transactions": [
                {
                    "date": "2026-09-10",
                    "description": "=CMD|'/C calc'!A0",
                    "category": "+Dangerous",
                    "channel": "Direct",
                    "type": "sale",
                    "currency": "USD",
                    "amount": 100.0,
                }
            ]
        },
    )
    assert export_resp.status_code == 200
    rows = list(csv.DictReader(io.StringIO(export_resp.text)))
    assert rows[0]["description"].startswith("'=")
    assert rows[0]["category"].startswith("'+")

    # Google OAuth unconfigured -> 503
    unconf = isolated_client.get("/api/auth/google/login", follow_redirects=False)
    assert unconf.status_code == 503

    # Google OAuth configured -> 302 redirect with PKCE S256 & state cookie
    monkeypatch.setenv("GOOGLE_CLIENT_ID", "demo-client-id")
    monkeypatch.setenv("GOOGLE_CLIENT_SECRET", "demo-client-secret")
    conf = isolated_client.get("/api/auth/google/login", follow_redirects=False)
    assert conf.status_code == 302
    loc = conf.headers["location"]
    assert "accounts.google.com/o/oauth2/v2/auth" in loc
    assert "code_challenge_method=S256" in loc
    assert "lf_oauth_state" in conf.headers.get("set-cookie", "")


def test_cross_tenant_tx_id_collision_and_legacy_pk_migration(
    isolated_client: TestClient, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Same client transaction ID used by different users must stay isolated per user."""
    csrf_a = _signup_and_verify(isolated_client, "Tenant A", "tenanta@example.com")
    resp_a = isolated_client.post(
        "/api/ledger/transactions",
        headers={"X-CSRF-Token": csrf_a},
        json={
            "id": "shared-id-1",
            "date": "2026-09-01",
            "description": "Tenant A Secret",
            "category": "Sales",
            "channel": "Direct",
            "type": "sale",
            "currency": "INR",
            "amount": 5000.0,
        },
    )
    assert resp_a.status_code == 200

    isolated_client.post("/api/auth/logout", headers={"X-CSRF-Token": csrf_a})
    csrf_b = _signup_and_verify(isolated_client, "Tenant B", "tenantb@example.com")
    resp_b = isolated_client.post(
        "/api/ledger/transactions",
        headers={"X-CSRF-Token": csrf_b},
        json={
            "id": "shared-id-1",
            "date": "2026-09-02",
            "description": "Tenant B Entry",
            "category": "Ops",
            "channel": "Card",
            "type": "expense",
            "currency": "USD",
            "amount": 120.0,
        },
    )
    assert resp_b.status_code == 200
    assert resp_b.json()["transactions"][0]["description"] == "Tenant B Entry"

    isolated_client.post("/api/auth/logout", headers={"X-CSRF-Token": csrf_b})
    isolated_client.post(
        "/api/auth/login",
        json={"email": "tenanta@example.com", "password": "StrongPass!99"},
    )
    ledger_a = isolated_client.get("/api/ledger").json()
    assert ledger_a["valid_count"] == 1
    assert ledger_a["analysis"]["transactions"][0]["description"] == "Tenant A Secret"

    # Legacy single-column PK migration preserves existing rows and switches to (user_id, id)
    legacy_db = tmp_path / "legacy.db"
    with sqlite3.connect(legacy_db) as conn:
        conn.execute(
            """
            CREATE TABLE users (
                id TEXT PRIMARY KEY, name TEXT NOT NULL, email TEXT UNIQUE NOT NULL,
                password_hash TEXT, google_sub TEXT UNIQUE, auth_provider TEXT NOT NULL DEFAULT 'email',
                email_verified INTEGER NOT NULL DEFAULT 0, accepted_terms INTEGER NOT NULL DEFAULT 0,
                accepted_terms_at TEXT, failed_login_attempts INTEGER NOT NULL DEFAULT 0,
                locked_until TEXT, created_at TEXT NOT NULL
            )
            """
        )
        conn.execute(
            """
            CREATE TABLE transactions (
                id TEXT PRIMARY KEY, user_id TEXT NOT NULL, date TEXT NOT NULL,
                description TEXT NOT NULL, category TEXT NOT NULL, channel TEXT NOT NULL,
                type TEXT NOT NULL, currency TEXT NOT NULL DEFAULT 'USD',
                amount REAL NOT NULL, created_at TEXT NOT NULL
            )
            """
        )
        conn.execute(
            "INSERT INTO users (id, name, email, created_at) VALUES ('u1', 'One', 'o@example.com', '2026-01-01')"
        )
        conn.execute(
            """
            INSERT INTO transactions VALUES
            ('tx1', 'u1', '2026-09-01', 'Legacy row', 'Sales', 'Direct', 'sale', 'USD', 42.0, '2026-09-01')
            """
        )
    monkeypatch.setenv("LEDGERFLOW_DB_PATH", str(legacy_db))
    database.ensure_composite_transactions_pk()
    with sqlite3.connect(legacy_db) as conn:
        pk_cols = {row[1] for row in conn.execute("PRAGMA table_info(transactions)").fetchall() if row[5] > 0}
        assert pk_cols == {"user_id", "id"}
        assert conn.execute("SELECT COUNT(*) FROM transactions").fetchone()[0] == 1


def test_xlsx_zip_guard_rate_limiter_bound_and_oauth_protections(
    isolated_client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Verify Excel ZIP safety, bounded rate limiter, Host header block, and Google sub lock."""
    # Excess archive entry count in .xlsx rejected cleanly without internal path leaks
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as zf:
        for i in range(210):
            zf.writestr(f"xl/entry_{i}.xml", "<x/>")
    with pytest.raises(ValueError, match="too many entries"):
        ingest_file_bytes(buf.getvalue(), "bomb.xlsx")

    # Corrupted xlsx upload returns safe generic message
    upload_err = isolated_client.post(
        "/api/upload",
        files={"file": ("corrupt.xlsx", b"not-a-zip", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")},
    )
    assert upload_err.status_code == 400
    assert "not a valid .xlsx workbook" in upload_err.json()["detail"]

    # Rate limiter caps distinct keys to prevent memory exhaustion
    limiter = SlidingWindowRateLimiter(max_requests=2, window_seconds=60, max_keys=3)
    for idx in range(10):
        assert limiter.check(f"ip-{idx}") is True
    assert len(limiter._hits) <= 3

    # Google account link clears unverified password hash & blocks mismatched sub
    database.create_email_user("Victim", "victim@example.com", "scrypt$fake$hash", True)
    linked = database.upsert_google_user("Victim Google", "victim@example.com", "sub-valid-1")
    assert linked["email_verified"] is True
    assert database.get_user_by_email("victim@example.com")["password_hash"] is None
    with pytest.raises(ValueError, match="Google account mismatch"):
        database.upsert_google_user("Attacker", "victim@example.com", "sub-other-2")

    # Untrusted Host header cannot poison OAuth redirect_uri fallback
    monkeypatch.setenv("GOOGLE_CLIENT_ID", "demo-client-id")
    monkeypatch.setenv("GOOGLE_CLIENT_SECRET", "demo-client-secret")
    monkeypatch.delenv("GOOGLE_REDIRECT_URI", raising=False)
    host_attack = isolated_client.get(
        "/api/auth/google/login",
        headers={"Host": "evil.attacker.example"},
        follow_redirects=False,
    )
    assert host_attack.status_code == 500
    assert "GOOGLE_REDIRECT_URI" in host_attack.json()["detail"]

    # Control characters stripped in SignupRequest & oversized batch payload rejected cleanly
    crlf_signup = isolated_client.post(
        "/api/auth/signup",
        json={
            "name": "Alice\r\nBcc:evil@example.com",
            "email": "crlftest@example.com",
            "password": "StrongPass!99",
            "accepted_terms": True,
        },
    )
    assert crlf_signup.status_code == 200
    stored_user = database.get_user_by_email("crlftest@example.com")
    assert "\r" not in stored_user["name"]
    assert "\n" not in stored_user["name"]

    oversized_analyze = isolated_client.post(
        "/api/analyze",
        json={"transactions": [{} for _ in range(10001)]},
    )
    assert oversized_analyze.status_code == 422


def test_mobile_menu_markup_and_perf_headers(isolated_client: TestClient) -> None:
    """Verify mobile nav menu markup, non-blocking head, gzip, and static cache headers."""
    home = isolated_client.get("/")
    assert home.status_code == 200
    assert 'id="btn-mobile-menu"' in home.text
    assert 'id="mobile-nav-drawer"' in home.text
    assert "chart.umd.min.js" not in home.text
    assert home.headers.get("cache-control") == "no-cache"

    css_resp = isolated_client.get("/static/style.css", headers={"Accept-Encoding": "gzip"})
    assert css_resp.status_code == 200
    assert css_resp.headers.get("cache-control") == "public, max-age=86400"
    assert css_resp.headers.get("content-encoding") == "gzip"

    for route in ("/-home", "/-upload", "/-transactions", "/-errors", "/-powerbi"):
        r = isolated_client.get(route)
        assert r.status_code == 200
        assert 'id="btn-mobile-menu"' in r.text
    assert isolated_client.get("/-unknown").status_code == 404

    cancel_cb = isolated_client.get(
        "/api/auth/google/callback?error=access_denied", follow_redirects=False
    )
    assert cancel_cb.status_code == 302
    assert cancel_cb.headers["location"] == "/-home?oauth_error=cancelled"


def test_world_currency_catalog_and_mixed_currency_conversion(
    isolated_client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Verify world currency API, navbar picker markup, and mixed-currency conversion."""
    home = isolated_client.get("/")
    assert home.status_code == 200
    assert 'id="btn-currency-picker"' in home.text
    assert 'id="currency-search"' in home.text

    curr_resp = isolated_client.get("/api/currencies")
    assert curr_resp.status_code == 200
    currencies = curr_resp.json()["currencies"]
    assert len(currencies) >= 140
    codes = {c["code"] for c in currencies}
    assert {"INR", "USD", "EUR", "GBP", "JPY", "AED", "NGN", "BRL", "PKR", "MGA"} <= codes

    # Stub deterministic USD-base rates so tests do not require external network
    async def _mock_rates(force_refresh: bool = False):
        return ({"USD": 1.0, "INR": 80.0, "EUR": 0.8}, "fallback")

    monkeypatch.setattr("backend.main.get_exchange_rates_async", _mock_rates)

    mixed_tx = [
        {
            "id": "m1",
            "date": "2026-10-01",
            "description": "US Client",
            "category": "SaaS Revenue",
            "channel": "Direct",
            "type": "sale",
            "currency": "USD",
            "amount": 100.0,
        },
        {
            "id": "m2",
            "date": "2026-10-02",
            "description": "EU Hosting",
            "category": "Cloud Infrastructure",
            "channel": "Online",
            "type": "expense",
            "currency": "EUR",
            "amount": 40.0,
        },
    ]

    inr_resp = isolated_client.post(
        "/api/analyze",
        json={"transactions": mixed_tx, "target_currency": "INR"},
    )
    assert inr_resp.status_code == 200
    inr_data = inr_resp.json()
    # 100 USD * 80 = 8000 INR sale; 40 EUR / 0.8 * 80 = 4000 INR expense -> Net 4000 INR
    assert inr_data["summary"]["display_currency"] == "INR"
    assert inr_data["summary"]["total_sales"] == 8000.0
    assert inr_data["summary"]["total_expenses"] == 4000.0
    assert inr_data["summary"]["net_balance"] == 4000.0
    assert inr_data["transactions"][0]["currency"] == "USD"
    assert inr_data["transactions"][0]["amount"] == 100.0
    assert inr_data["transactions"][0]["converted_currency"] == "INR"
    assert inr_data["transactions"][0]["converted_amount"] == 8000.0

    usd_resp = isolated_client.post(
        "/api/analyze",
        json={"transactions": mixed_tx, "target_currency": "USD"},
    )
    assert usd_resp.status_code == 200
    usd_data = usd_resp.json()
    assert usd_data["summary"]["display_currency"] == "USD"
    assert usd_data["summary"]["total_sales"] == 100.0
    assert usd_data["summary"]["total_expenses"] == 50.0
    assert usd_data["summary"]["net_balance"] == 50.0


def test_profile_photo_and_username_persistence_and_security(
    isolated_client: TestClient,
) -> None:
    """Verify profile photo/username updates, magic-byte image guard, CSRF, and uniqueness."""
    import base64

    # Unauthenticated request rejected
    unauth = isolated_client.put("/api/auth/profile", json={"name": "Nope"})
    assert unauth.status_code == 401

    csrf_a = _signup_and_verify(isolated_client, "Ashish", "ashish.profile@example.com")

    # Missing CSRF rejected
    no_csrf = isolated_client.put("/api/auth/profile", json={"name": "Ashish K"})
    assert no_csrf.status_code == 403

    # SVG XSS image rejected
    svg_b64 = base64.b64encode(b"<svg onload=alert(1)></svg>").decode("ascii")
    bad_svg = isolated_client.put(
        "/api/auth/profile",
        headers={"X-CSRF-Token": csrf_a},
        json={
            "name": "Ashish",
            "username": "ashish_k",
            "avatar_url": f"data:image/svg+xml;base64,{svg_b64}",
        },
    )
    assert bad_svg.status_code == 400

    # Fake PNG header rejected
    fake_png_b64 = base64.b64encode(b"NOTAPNGDATA").decode("ascii")
    bad_png = isolated_client.put(
        "/api/auth/profile",
        headers={"X-CSRF-Token": csrf_a},
        json={
            "name": "Ashish",
            "username": "ashish_k",
            "avatar_url": f"data:image/png;base64,{fake_png_b64}",
        },
    )
    assert bad_png.status_code == 400

    # Invalid username rejected
    bad_user = isolated_client.put(
        "/api/auth/profile",
        headers={"X-CSRF-Token": csrf_a},
        json={"name": "Ashish", "username": "<script>"},
    )
    assert bad_user.status_code == 400

    # Valid PNG + @handle persists across session checks
    valid_png_b64 = base64.b64encode(b"\x89PNG\r\n\x1a\n" + b"\x00" * 16).decode("ascii")
    avatar_uri = f"data:image/png;base64,{valid_png_b64}"
    ok = isolated_client.put(
        "/api/auth/profile",
        headers={"X-CSRF-Token": csrf_a},
        json={"name": "Ashish Kumar", "username": "@Ash.Flow", "avatar_url": avatar_uri},
    )
    assert ok.status_code == 200
    assert ok.json()["username"] == "ash.flow"
    assert ok.json()["avatar_url"] == avatar_uri

    me = isolated_client.get("/api/auth/me").json()["user"]
    assert me["name"] == "Ashish Kumar"
    assert me["username"] == "ash.flow"
    assert me["avatar_url"] == avatar_uri

    # Duplicate username owned by another user rejected with 409
    isolated_client.post("/api/auth/logout", headers={"X-CSRF-Token": csrf_a})
    csrf_b = _signup_and_verify(isolated_client, "Second User", "second.profile@example.com")
    dup = isolated_client.put(
        "/api/auth/profile",
        headers={"X-CSRF-Token": csrf_b},
        json={"name": "Second User", "username": "ASH.FLOW"},
    )
    assert dup.status_code == 409


def test_gmail_smtp_signup_delivery_and_unverified_resignup(isolated_client, monkeypatch):
    import re
    import smtplib

    from backend import security

    # Gmail host without sender credentials falls back safely to local verification mode
    monkeypatch.setenv("SMTP_HOST", "smtp.gmail.com")
    monkeypatch.delenv("SMTP_USER", raising=False)
    monkeypatch.delenv("SMTP_PASS", raising=False)
    assert security.is_smtp_configured() is False

    # Configure Gmail SMTP with spaced App Password and dummy local From header
    monkeypatch.setenv("SMTP_USER", "sender@gmail.com")
    monkeypatch.setenv("SMTP_PASS", "abcd efgh ijkl mnop")
    monkeypatch.setenv("SMTP_FROM", "no-reply@ledgerflow.local")
    assert security.is_smtp_configured() is True

    captured = {
        "connections": [],
        "tls": 0,
        "logins": [],
        "messages": [],
    }

    class DummySMTP:
        def __init__(self, host, port, timeout=None):
            captured["connections"].append((host, port, timeout))

        def __enter__(self):
            return self

        def __exit__(self, exc_type, exc, tb):
            return False

        def ehlo(self):
            return (250, b"ok")

        def starttls(self, context=None):
            captured["tls"] += 1

        def login(self, user, password):
            captured["logins"].append((user, password))

        def send_message(self, msg):
            captured["messages"].append(msg)

    monkeypatch.setattr(smtplib, "SMTP", DummySMTP)

    res1 = isolated_client.post(
        "/api/auth/signup",
        json={
            "name": "Initial User",
            "email": "receiver@gmail.com",
            "password": "StrongPassword!123",
            "accepted_terms": True,
        },
    )
    assert res1.status_code == 200
    body1 = res1.json()
    assert body1["delivery_mode"] == "smtp"
    assert "local_verification_code" not in body1
    assert "local_outbox_message" not in body1
    assert captured["tls"] == 1
    assert captured["logins"] == [("sender@gmail.com", "abcdefghijklmnop")]
    assert len(captured["messages"]) == 1

    msg1 = captured["messages"][0]
    assert msg1["To"] == "receiver@gmail.com"
    assert msg1["From"] == "sender@gmail.com"
    parts1 = {part.get_content_type(): part.get_content() for part in msg1.iter_parts()}
    assert "text/plain" in parts1
    assert "text/html" in parts1
    code1_match = re.search(r"\b(\d{6})\b", parts1["text/plain"])
    assert code1_match is not None
    assert code1_match.group(1) not in res1.text
    assert code1_match.group(1) in parts1["text/html"]

    # Unverified re-signup refreshes the user's name and sends a fresh email code
    res2 = isolated_client.post(
        "/api/auth/signup",
        json={
            "name": "Updated <User>",
            "email": "receiver@gmail.com",
            "password": "NewStrongPass!456",
            "accepted_terms": True,
        },
    )
    assert res2.status_code == 200
    body2 = res2.json()
    assert body2["delivery_mode"] == "smtp"
    assert "local_verification_code" not in body2
    assert "local_outbox_message" not in body2
    assert len(captured["messages"]) == 2

    msg2 = captured["messages"][1]
    parts2 = {part.get_content_type(): part.get_content() for part in msg2.iter_parts()}
    code2_match = re.search(r"\b(\d{6})\b", parts2["text/plain"])
    assert code2_match is not None
    assert code2_match.group(1) not in res2.text
    assert "Updated &lt;User&gt;" in parts2["text/html"]

    verify = isolated_client.post(
        "/api/auth/verify",
        json={"email": "receiver@gmail.com", "code": code2_match.group(1)},
    )
    assert verify.status_code == 200
    assert verify.json()["user"]["name"] == "Updated <User>"
    assert verify.json()["user"]["email"] == "receiver@gmail.com"

    # Verify frontend uses 6 OTP number blocks without local outbox preview or "6-digit" label
    html_res = isolated_client.get("/")
    assert html_res.status_code == 200
    html_body = html_res.text
    assert 'id="verify-otp-grid"' in html_body
    assert html_body.count('class="otp-digit"') == 6
    assert "verify-outbox-box" not in html_body
    assert "6-digit verification code" not in html_body.lower()


def test_live_dotenv_smtp_reload_without_restart(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    """Saving single-sender SMTP creds in .env activates delivery without process restart."""
    from backend import security

    env_file = tmp_path / ".env"
    env_file.write_text("SMTP_HOST=smtp.gmail.com\nSMTP_USER=\nSMTP_PASS=\n", encoding="utf-8")
    monkeypatch.setattr(security, "_ENV_FILE", env_file)
    monkeypatch.delenv("LEDGERFLOW_SKIP_DOTENV", raising=False)
    monkeypatch.delenv("SMTP_HOST", raising=False)
    monkeypatch.delenv("SMTP_USER", raising=False)
    monkeypatch.delenv("SMTP_PASS", raising=False)

    assert security.is_smtp_configured() is False

    env_file.write_text(
        "SMTP_HOST=smtp.gmail.com\nSMTP_PORT=587\nSMTP_USER=bot@gmail.com\nSMTP_PASS=abcd efgh ijkl mnop\n",
        encoding="utf-8",
    )
    assert security.is_smtp_configured() is True
    assert security._get_mail_setting("SMTP_USER") == "bot@gmail.com"


def test_empty_hero_upload_and_dashboard_reveal(isolated_client: TestClient) -> None:
    """Initial home renders black Christmas snowfall hero with borderless Upload symbol before dashboard."""
    html = isolated_client.get("/").text
    assert 'id="home-empty-hero"' in html
    assert 'id="hero-snow-canvas"' in html
    assert 'class="hero-xmas-skyline"' in html
    assert 'id="home-upload-zone"' in html
    assert 'id="btn-hero-upload"' in html
    assert 'class="hero-upload-plain"' in html
    assert 'class="hero-upload-word">Upload</span>' in html
    assert 'class="hero-glass-btn"' not in html
    assert "Upload your ledger file" not in html
    assert "Drop a CSV, JSON, or Excel file to analyze sales and expenses" in html
    assert 'id="home-dashboard" class="home-dashboard hidden"' in html
    assert 'id="btn-home-upload-more"' in html
    assert "Upload more" in html

    css_text = isolated_client.get("/static/style.css").text
    assert ".hero-landing::before" not in css_text
    assert ".status-banner" not in css_text
    assert 'id="status-banner"' not in html
    assert 'id="btn-files-history"' in html
    assert 'id="files-modal"' in html
    assert 'id="files-history-list"' in html


def test_file_history_pause_toggle_delete_and_idor(isolated_client: TestClient) -> None:
    """Verify multi-file history timestamps, temporary active toggle, delete, and IDOR checks."""
    csrf_a = _signup_and_verify(isolated_client, "Files User A", "files.a@example.com")

    csv_1 = (
        "date,description,category,channel,type,currency,amount\n"
        "2026-11-01,First File Deal,SaaS Revenue,Direct,sale,INR,5000\n"
    ).encode("utf-8")
    csv_2 = (
        "date,description,category,channel,type,currency,amount\n"
        "2026-11-02,Second File Expense,Operations,Online,expense,INR,1200\n"
        "2026-11-02,,Operations,Online,expense,INR,-5\n"
    ).encode("utf-8")

    up1 = isolated_client.post(
        "/api/upload",
        headers={"X-CSRF-Token": csrf_a},
        files={"file": ("november_sales.csv", csv_1, "text/csv")},
    )
    assert up1.status_code == 200
    f1_id = up1.json()["source_id"]
    assert f1_id is not None

    up2 = isolated_client.post(
        "/api/upload",
        headers={"X-CSRF-Token": csrf_a},
        files={"file": ("november_expenses.csv", csv_2, "text/csv")},
    )
    assert up2.status_code == 200
    f2_id = up2.json()["source_id"]
    assert f2_id is not None
    assert f2_id != f1_id

    ledger = isolated_client.get("/api/ledger").json()
    assert len(ledger["files"]) == 2
    by_id = {item["id"]: item for item in ledger["files"]}
    assert by_id[f1_id]["filename"] == "november_sales.csv"
    assert by_id[f1_id]["valid_count"] == 1
    assert by_id[f1_id]["is_active"] is True
    assert bool(by_id[f1_id]["uploaded_at"])
    assert by_id[f2_id]["quarantine_count"] == 1

    # Temporarily unselect/pause file 1 cleanly
    pause = isolated_client.patch(
        f"/api/ledger/files/{f1_id}",
        headers={"X-CSRF-Token": csrf_a},
        json={"is_active": False},
    )
    assert pause.status_code == 200
    assert pause.json()["is_active"] is False

    # Other user cannot toggle or delete User A's files (IDOR blocked)
    isolated_client.post("/api/auth/logout", headers={"X-CSRF-Token": csrf_a})
    csrf_b = _signup_and_verify(isolated_client, "Files User B", "files.b@example.com")
    assert (
        isolated_client.patch(
            f"/api/ledger/files/{f1_id}",
            headers={"X-CSRF-Token": csrf_b},
            json={"is_active": True},
        ).status_code
        == 404
    )
    assert (
        isolated_client.delete(
            f"/api/ledger/files/{f1_id}",
            headers={"X-CSRF-Token": csrf_b},
        ).status_code
        == 404
    )

    # Re-login as User A, re-enable file 1, and permanently delete file 1 only
    isolated_client.post("/api/auth/logout", headers={"X-CSRF-Token": csrf_b})
    login_a = isolated_client.post(
        "/api/auth/login",
        json={"email": "files.a@example.com", "password": "StrongPass!99"},
    )
    assert login_a.status_code == 200
    csrf_a2 = login_a.json()["csrf_token"]

    re_enable = isolated_client.patch(
        f"/api/ledger/files/{f1_id}",
        headers={"X-CSRF-Token": csrf_a2},
        json={"is_active": True},
    )
    assert re_enable.status_code == 200
    assert re_enable.json()["is_active"] is True

    delete_f1 = isolated_client.delete(
        f"/api/ledger/files/{f1_id}",
        headers={"X-CSRF-Token": csrf_a2},
    )
    assert delete_f1.status_code == 200

    after = isolated_client.get("/api/ledger").json()
    assert [f["id"] for f in after["files"]] == [f2_id]
    assert len(after["analysis"]["transactions"]) == 1
    assert after["analysis"]["transactions"][0]["source_id"] == f2_id


def test_ingestion_caps_zip_traversal_concurrency_and_csv_hardening(
    isolated_client: TestClient, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Verify row limits, zip path-traversal guard, thread-safe limiter, whitespace CSV escaping, and DB hygiene."""
    import concurrent.futures

    from backend.ingestion import MAX_TABULAR_ROWS
    from backend.security import sanitize_csv_cell

    assert sanitize_csv_cell("  =HYPERLINK(\"http://evil\")") == "'  =HYPERLINK(\"http://evil\")"
    assert sanitize_csv_cell("\n@SUM(A1)") == "'\n@SUM(A1)"

    # CSV and JSON row limits enforced consistently at 10,000 rows
    big_csv = (
        "date,description,category,channel,type,amount\n"
        + "2026-01-01,Item,Ops,Direct,sale,10\n" * (MAX_TABULAR_ROWS + 1)
    ).encode("utf-8")
    with pytest.raises(ValueError, match="exceeds"):
        ingest_file_bytes(big_csv, "too_many.csv")

    big_json = ("[" + ",".join('{"a":1}' for _ in range(MAX_TABULAR_ROWS + 1)) + "]").encode("utf-8")
    with pytest.raises(ValueError, match="exceeds"):
        ingest_file_bytes(big_json, "too_many.json")

    # XLSX archive path traversal entry rejected
    trav_buf = io.BytesIO()
    with zipfile.ZipFile(trav_buf, "w") as zf:
        zf.writestr("../outside.xml", "<bad/>")
    with pytest.raises(ValueError, match="path"):
        ingest_file_bytes(trav_buf.getvalue(), "traversal.xlsx")

    # SlidingWindowRateLimiter stays exact under multi-threaded load
    limiter = SlidingWindowRateLimiter(max_requests=10, window_seconds=60)
    with concurrent.futures.ThreadPoolExecutor(max_workers=8) as pool:
        results = list(pool.map(lambda _: limiter.check("burst-ip"), range(40)))
    assert sum(1 for ok in results if ok) == 10

    # Whitespace-prefixed formulas and crafted IDs are neutralized in CSV export
    export_resp = isolated_client.post(
        "/api/export",
        json={
            "transactions": [
                {
                    "id": "=BADID",
                    "date": "2026-10-15",
                    "description": "  =HYPERLINK(\"http://evil\")",
                    "category": "Ops",
                    "channel": "Direct",
                    "type": "expense",
                    "currency": "USD",
                    "amount": 25.0,
                }
            ]
        },
    )
    assert export_resp.status_code == 200
    rows = list(csv.DictReader(io.StringIO(export_resp.text)))
    assert rows[0]["id"].startswith("'=")
    assert rows[0]["description"].startswith("'=")

    # Legacy PK migration preserves existing source_id column when present
    mig_db = tmp_path / "legacy_with_source.db"
    with sqlite3.connect(mig_db) as conn:
        conn.execute("CREATE TABLE users (id TEXT PRIMARY KEY)")
        conn.execute("INSERT INTO users VALUES ('u1')")
        conn.execute(
            """
            CREATE TABLE transactions (
                id TEXT PRIMARY KEY, user_id TEXT NOT NULL, source_id TEXT,
                date TEXT NOT NULL, description TEXT NOT NULL, category TEXT NOT NULL,
                channel TEXT NOT NULL, type TEXT NOT NULL, currency TEXT NOT NULL DEFAULT 'USD',
                amount REAL NOT NULL, created_at TEXT NOT NULL
            )
            """
        )
        conn.execute(
            """
            INSERT INTO transactions VALUES
            ('tx1', 'u1', 'file-abc', '2026-09-01', 'Row', 'Sales', 'Direct', 'sale', 'INR', 99.0, '2026-09-01')
            """
        )
    monkeypatch.setenv("LEDGERFLOW_DB_PATH", str(mig_db))
    database.ensure_composite_transactions_pk()
    with sqlite3.connect(mig_db) as conn:
        row = conn.execute("SELECT source_id FROM transactions WHERE id = 'tx1'").fetchone()
        assert row is not None and row[0] == "file-abc"


def test_aes_encryption_force_https_bot_defense_and_layout(
    isolated_client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Verify AES-256-GCM DB encryption, forced HTTPS/HSTS, bot blocking, robots.txt, and layout."""
    from backend import security

    # 1) AES-256-GCM encryption at rest with transparent owner decryption
    monkeypatch.setenv("LEDGERFLOW_ENCRYPTION_KEY", "test-master-secret-key-2026")
    assert security.is_encryption_enabled() is True
    csrf = _signup_and_verify(isolated_client, "Crypto User", "crypto@example.com")
    add_res = isolated_client.post(
        "/api/ledger/transactions",
        headers={"X-CSRF-Token": csrf},
        json={
            "id": "tx-secret-1",
            "date": "2026-12-01",
            "description": "Confidential Client Retainer",
            "category": "Consulting",
            "channel": "Wire",
            "type": "sale",
            "currency": "INR",
            "amount": 12500.0,
        },
    )
    assert add_res.status_code == 200

    # Raw SQLite column holds ciphertext, never plaintext description
    with sqlite3.connect(os.environ["LEDGERFLOW_DB_PATH"]) as conn:
        raw_desc = conn.execute(
            "SELECT description FROM transactions WHERE id = 'tx-secret-1'"
        ).fetchone()[0]
    assert raw_desc.startswith("enc:v1:")
    assert "Confidential" not in raw_desc

    # Authenticated ledger endpoint decrypts transparently
    ledger = isolated_client.get("/api/ledger")
    assert ledger.status_code == 200
    assert ledger.json()["analysis"]["transactions"][0]["description"] == "Confidential Client Retainer"

    # Tampered ciphertext fails closed
    with pytest.raises(Exception):
        security.decrypt_field(raw_desc[:-4] + "AAAA")

    # 2) Forced HTTPS redirect and HSTS / COOP / CORP / X-Robots-Tag
    monkeypatch.setenv("FORCE_HTTPS", "true")
    http_req = isolated_client.get(
        "/api/health",
        headers={"X-Forwarded-Proto": "http", "Host": "ledgerflow.example"},
        follow_redirects=False,
    )
    assert http_req.status_code == 301
    assert http_req.headers["location"].startswith("https://ledgerflow.example/api/health")
    assert "max-age=63072000" in http_req.headers.get("strict-transport-security", "")

    https_req = isolated_client.get(
        "/api/health",
        headers={"X-Forwarded-Proto": "https"},
    )
    assert https_req.status_code == 200
    assert https_req.headers["cross-origin-opener-policy"] == "same-origin"
    assert https_req.headers["cross-origin-resource-policy"] == "same-origin"
    assert "noindex" in https_req.headers["x-robots-tag"]
    monkeypatch.delenv("FORCE_HTTPS", raising=False)

    # 3) AI/chatbot crawler & scanner blocking + robots.txt + security.txt
    for ua in ("GPTBot/1.0", "ClaudeBot/1.0", "sqlmap/1.8"):
        blocked = isolated_client.get("/api/currencies", headers={"User-Agent": ua})
        assert blocked.status_code == 403

    robots = isolated_client.get("/robots.txt")
    assert robots.status_code == 200
    assert "GPTBot" in robots.text
    assert "Disallow: /api/" in robots.text

    sec_txt = isolated_client.get("/.well-known/security.txt")
    assert sec_txt.status_code == 200

    # 4) Turnstile hook fails closed when configured and token missing
    monkeypatch.setenv("TURNSTILE_SECRET_KEY", "dummy-turnstile-secret")
    assert isolated_client.get("/api/auth/providers").json()["turnstile_configured"] is True
    blocked_login = isolated_client.post(
        "/api/auth/login",
        json={"email": "crypto@example.com", "password": "StrongPass!99"},
    )
    assert blocked_login.status_code == 403
    monkeypatch.delenv("TURNSTILE_SECRET_KEY", raising=False)

    # 5) Layout markup confirms Top categories moved below charts + scroll reveals present
    home_html = isolated_client.get("/").text
    assert "categories-section" in home_html
    assert "home-equal-grid" in home_html
    assert "data-reveal" in home_html
    assert home_html.index('id="channel-chart"') < home_html.index('id="category-breakdown-list"')




