"""FastAPI REST endpoints, security middleware, auth flows, and user ledger persistence."""

from __future__ import annotations

import asyncio
import csv
import hmac
import io
import json
import os
import urllib.parse
import uuid
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Literal

import httpx
from dotenv import load_dotenv
from fastapi import Cookie, FastAPI, File, Header, HTTPException, Query, Request, Response, UploadFile
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import FileResponse, JSONResponse, PlainTextResponse, RedirectResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles

from backend import database
from backend.currencies import WORLD_CURRENCIES, get_cached_rates, get_exchange_rates_async
from backend.ingestion import ingest_file_bytes, ingest_file_path
from backend.models import (
    AnalyzeResponse,
    AuthSessionResponse,
    AuthUserOut,
    FileToggleRequest,
    FilterRequest,
    IngestionResponse,
    LoginRequest,
    ProfileUpdateRequest,
    QuarantineRecord,
    ResendCodeRequest,
    SignupRequest,
    SignupResponse,
    TransactionIn,
    UploadedFileOut,
    VerifyEmailRequest,
)
from backend.pipeline import analyze_transactions
from backend.security import (
    SlidingWindowRateLimiter,
    build_pkce_challenge,
    generate_token,
    generate_verification_code,
    hash_password,
    is_blocked_bot_agent,
    is_google_oauth_configured,
    is_smtp_configured,
    is_turnstile_configured,
    sanitize_csv_cell,
    send_signup_message,
    validate_avatar_data_url,
    validate_email_address,
    validate_password_strength,
    validate_username,
    verify_password,
    verify_turnstile_token,
)

BASE_DIR = Path(__file__).resolve().parent.parent
load_dotenv(BASE_DIR / ".env")

FRONTEND_DIR = BASE_DIR / "frontend"
SAMPLE_DATA_DIR = BASE_DIR / "sample_data"

SESSION_COOKIE_NAME = "lf_session"
OAUTH_STATE_COOKIE = "lf_oauth_state"
MAX_UPLOAD_BYTES = 5 * 1024 * 1024

SAMPLE_FILES: dict[str, Path] = {
    "sales": SAMPLE_DATA_DIR / "sales_sample.csv",
    "expenses": SAMPLE_DATA_DIR / "expenses_sample.json",
}

EXPORT_FIELDS = [
    "id",
    "date",
    "description",
    "category",
    "channel",
    "type",
    "currency",
    "amount",
    "converted_currency",
    "converted_amount",
    "signed_amount",
    "running_balance",
    "step_delta",
    "is_anomaly",
    "anomaly_reason",
]

auth_rate_limiter = SlidingWindowRateLimiter(max_requests=25, window_seconds=60)
api_rate_limiter = SlidingWindowRateLimiter(max_requests=120, window_seconds=60)
_DUMMY_PASSWORD_HASH = hash_password("Dummy!Pass123")


@asynccontextmanager
async def lifespan(_app: FastAPI):
    """Initialize SQLite schema cleanly at startup."""
    database.init_db()
    yield


database.init_db()

try:
    from dotenv import load_dotenv

    load_dotenv(override=False)
except ImportError:
    pass

_is_production = os.environ.get("ENV", "").strip().lower() == "production"


def _resolve_google_redirect_uri(request) -> str:
    """Resolve Google OAuth callback URL while blocking untrusted Host-header fallbacks."""
    from urllib.parse import urlparse

    configured = os.environ.get("GOOGLE_REDIRECT_URI", "").strip()
    if configured:
        return configured
    candidate = str(request.url_for("google_oauth_callback"))
    if urlparse(candidate).hostname not in {"127.0.0.1", "localhost"}:
        raise HTTPException(
            status_code=500,
            detail="GOOGLE_REDIRECT_URI must be set explicitly outside localhost",
        )
    return candidate


app = FastAPI(
    title="LedgerFlow API",
    description="Personal and business ledger with verified auth and SQLite persistence.",
    version="2.0.0",
    lifespan=lifespan,
    docs_url=None if _is_production else "/docs",
    redoc_url=None if _is_production else "/redoc",
    openapi_url=None if _is_production else "/openapi.json",
)
app.add_middleware(GZipMiddleware, minimum_size=500)


@app.exception_handler(Exception)
async def _unhandled_exception_handler(request, exc: Exception):
    import logging
    from fastapi.responses import JSONResponse

    logging.getLogger("ledgerflow").exception("Unhandled server error on %s", request.url.path)
    return JSONResponse(status_code=500, content={"detail": "Internal server error"})


def _effective_scheme(request: Request) -> str:
    """Resolve client scheme honoring Cloudflare / reverse proxy X-Forwarded-Proto."""
    forwarded = request.headers.get("x-forwarded-proto", "").split(",")[0].strip().lower()
    if forwarded in {"http", "https"}:
        return forwarded
    return request.url.scheme.lower()


def _should_force_https(request: Request) -> bool:
    """Return True when HTTP traffic should be redirected permanently to HTTPS."""
    host = (request.url.hostname or "").lower()
    if host in {"127.0.0.1", "localhost", "testserver"}:
        return os.environ.get("FORCE_HTTPS", "").strip().lower() in {"1", "true", "yes"}
    env_prod = os.environ.get("ENV", "").strip().lower() == "production"
    force_flag = os.environ.get("FORCE_HTTPS", "").strip().lower() in {"1", "true", "yes"}
    return env_prod or force_flag


@app.middleware("http")
async def security_headers_middleware(request: Request, call_next: Any) -> Response:
    """Enforce HTTPS, block known AI/scanner bots on APIs, rate-limit, and attach security headers."""
    scheme = _effective_scheme(request)
    if scheme == "http" and _should_force_https(request):
        host_header = request.headers.get("host") or request.url.netloc
        # Sanitize host header against CRLF injection
        safe_host = host_header.replace("\r", "").replace("\n", "").strip()
        target_url = f"https://{safe_host}{request.url.path}"
        if request.url.query:
            target_url = f"{target_url}?{request.url.query}"
        redirect = RedirectResponse(url=target_url, status_code=301)
        redirect.headers["Strict-Transport-Security"] = "max-age=63072000; includeSubDomains; preload"
        return redirect

    path = request.url.path
    if path.startswith("/api/"):
        if is_blocked_bot_agent(request.headers.get("user-agent")):
            return JSONResponse(
                status_code=403,
                content={"detail": "Automated crawlers and scanners are not permitted"},
            )
        if not path.startswith("/api/health") and not api_rate_limiter.check(_client_ip(request)):
            return JSONResponse(
                status_code=429,
                content={"detail": "Rate limit exceeded — please slow down"},
                headers={"Retry-After": "60"},
            )

    response = await call_next(request)
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["X-Frame-Options"] = "DENY"
    response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
    response.headers["Permissions-Policy"] = "geolocation=(), microphone=(), camera=()"
    response.headers["Cross-Origin-Opener-Policy"] = "same-origin"
    response.headers["Cross-Origin-Resource-Policy"] = "same-origin"
    response.headers["Content-Security-Policy"] = (
        "default-src 'self'; "
        "script-src 'self'; "
        "style-src 'self' https://fonts.googleapis.com 'unsafe-inline'; "
        "font-src 'self' https://fonts.gstatic.com; "
        "img-src 'self' data:; "
        "connect-src 'self'; "
        "frame-ancestors 'none'; "
        "object-src 'none'; "
        "base-uri 'self'"
    )
    if scheme == "https" or _should_force_https(request):
        response.headers["Strict-Transport-Security"] = "max-age=63072000; includeSubDomains; preload"
    if path.startswith("/api/"):
        response.headers["X-Robots-Tag"] = "noindex, nofollow, noarchive"
    if path.startswith("/api/auth") or path.startswith("/api/ledger"):
        response.headers["Cache-Control"] = "no-store"
    elif path.startswith("/static/"):
        response.headers["Cache-Control"] = "public, max-age=86400"
    elif path == "/":
        response.headers["Cache-Control"] = "no-cache"
    return response


if FRONTEND_DIR.exists():
    app.mount("/static", StaticFiles(directory=str(FRONTEND_DIR)), name="static")


def _client_ip(request: Request) -> str:
    """Extract client IP address for rate limiting."""
    return request.client.host if request.client else "unknown"


def _enforce_auth_rate_limit(request: Request) -> None:
    """Reject excessive authentication attempts from the same IP."""
    if not auth_rate_limiter.check(_client_ip(request)):
        raise HTTPException(
            status_code=429,
            detail="Too many authentication attempts — please wait a minute and try again",
        )


def _cookie_secure(request: Request) -> bool:
    """Enable Secure cookies over HTTPS or when COOKIE_SECURE=true."""
    env_flag = os.environ.get("COOKIE_SECURE", "").strip().lower()
    if env_flag in {"1", "true", "yes"}:
        return True
    return request.url.scheme == "https"


def _set_session_cookie(response: Response, request: Request, raw_token: str) -> None:
    """Set HttpOnly, SameSite=Lax session cookie inaccessible to JS."""
    response.set_cookie(
        key=SESSION_COOKIE_NAME,
        value=raw_token,
        httponly=True,
        samesite="lax",
        secure=_cookie_secure(request),
        max_age=60 * 60 * 24 * 7,
        path="/",
    )


def _require_session(
    lf_session: str | None = Cookie(default=None, alias=SESSION_COOKIE_NAME),
) -> tuple[dict[str, Any], str]:
    """Authenticate current request via HttpOnly session cookie."""
    sess = database.get_session_user(lf_session)
    if not sess:
        raise HTTPException(status_code=401, detail="Authentication required")
    return sess


def _verify_csrf(expected_csrf: str, provided_csrf: str | None) -> None:
    """Verify state-changing request carries matching CSRF token in constant time."""
    if not provided_csrf or not hmac.compare_digest(expected_csrf, provided_csrf):
        raise HTTPException(status_code=403, detail="Invalid or missing CSRF token")


def _run_ingestion_analysis(
    valid_rows: list[dict[str, Any]],
    quarantine_log: list[QuarantineRecord],
    filename: str,
    source_id: str | None = None,
    files: list[UploadedFileOut] | None = None,
) -> IngestionResponse:
    """Validate ingested rows through FilterRequest + analyze_transactions."""
    request = FilterRequest(transactions=[TransactionIn(**row) for row in valid_rows])
    analysis = analyze_transactions(request)
    return IngestionResponse(
        filename=filename,
        source_id=source_id,
        valid_count=len(valid_rows),
        quarantine_count=len(quarantine_log),
        quarantine_log=quarantine_log,
        analysis=analysis,
        files=files or [],
    )


# Core pages & health


SPA_ROUTES = {"home", "upload", "transactions", "errors", "powerbi"}


@app.get("/")
async def serve_dashboard() -> FileResponse:
    """Serve the interactive LedgerFlow dashboard HTML."""
    index_path = FRONTEND_DIR / "index.html"
    if not index_path.exists():
        raise HTTPException(status_code=404, detail="Frontend dashboard not found")
    return FileResponse(index_path)


@app.get("/-{route_name}")
async def serve_dashboard_route(route_name: str) -> FileResponse:
    """Serve the SPA HTML for dash-prefixed LedgerFlow routes (/-home, /-upload, etc.)."""
    if route_name.lower() not in SPA_ROUTES:
        raise HTTPException(status_code=404, detail="Page not found")
    index_path = FRONTEND_DIR / "index.html"
    if not index_path.exists():
        raise HTTPException(status_code=404, detail="Frontend dashboard not found")
    return FileResponse(index_path)


@app.get("/robots.txt", response_class=PlainTextResponse)
async def robots_txt() -> str:
    """Disallow AI/chatbot crawlers and API scraping across LedgerFlow."""
    return (
        "User-agent: GPTBot\nDisallow: /\n\n"
        "User-agent: ChatGPT-User\nDisallow: /\n\n"
        "User-agent: ClaudeBot\nDisallow: /\n\n"
        "User-agent: anthropic-ai\nDisallow: /\n\n"
        "User-agent: CCBot\nDisallow: /\n\n"
        "User-agent: Bytespider\nDisallow: /\n\n"
        "User-agent: PerplexityBot\nDisallow: /\n\n"
        "User-agent: Google-Extended\nDisallow: /\n\n"
        "User-agent: *\nDisallow: /api/\n"
    )


@app.get("/.well-known/security.txt", response_class=PlainTextResponse)
async def security_txt() -> str:
    """Publish responsible security disclosure metadata."""
    return (
        "Contact: https://github.com/ledgerflow/security\n"
        "Preferred-Languages: en\n"
        "Policy: Report vulnerabilities privately before public disclosure.\n"
    )


@app.get("/api/health")
async def health_check() -> dict[str, str]:
    """Return service health status."""
    return {"status": "ok"}


# Authentication & email verification


@app.get("/api/auth/providers")
async def auth_providers() -> dict[str, bool]:
    """Expose whether external Google OAuth, SMTP email, and Turnstile are configured."""
    return {
        "google_configured": is_google_oauth_configured(),
        "smtp_configured": is_smtp_configured(),
        "turnstile_configured": is_turnstile_configured(),
    }


@app.post("/api/auth/signup", response_model=SignupResponse)
async def signup(
    payload: SignupRequest,
    request: Request,
    x_turnstile_token: str | None = Header(default=None, alias="X-Turnstile-Token"),
) -> SignupResponse:
    """Register a user with Terms acceptance, scrypt password hash, and verification message."""
    _enforce_auth_rate_limit(request)

    if is_turnstile_configured():
        ok_bot = await verify_turnstile_token(x_turnstile_token, _client_ip(request))
        if not ok_bot:
            raise HTTPException(status_code=403, detail="Bot verification failed")

    if not payload.accepted_terms:
        raise HTTPException(
            status_code=400,
            detail="You must accept the Terms of Service and Privacy Policy to create an account",
        )

    try:
        clean_email = validate_email_address(payload.email)
        clean_password = validate_password_strength(payload.password)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    existing = database.get_user_by_email(clean_email)
    if existing:
        if bool(existing["email_verified"]):
            raise HTTPException(
                status_code=409,
                detail="An account with this email already exists — please sign in",
            )
        # Refresh unverified registration details before issuing a new verification code
        database.update_unverified_user(
            existing["id"], payload.name, hash_password(clean_password)
        )
        user = database.get_user_by_id(existing["id"])
        assert user is not None
    else:
        pw_hash = hash_password(clean_password)
        user = database.create_email_user(
            name=payload.name,
            email=clean_email,
            password_hash=pw_hash,
            accepted_terms=True,
        )

    code = generate_verification_code()
    database.store_verification_code(user["id"], code)

    try:
        delivery_mode, subject, _body = await asyncio.to_thread(
            send_signup_message, clean_email, user["name"], code
        )
    except Exception as exc:
        raise HTTPException(
            status_code=502,
            detail="Could not send verification email — check SMTP credentials",
        ) from exc

    audit_summary = (
        "Verification email sent via SMTP (code redacted)."
        if delivery_mode == "smtp"
        else "SMTP unconfigured — configure SMTP_USER and SMTP_PASS in .env to deliver email."
    )
    database.log_outbox_message(user["id"], clean_email, subject, audit_summary, delivery_mode)

    if delivery_mode == "smtp":
        return SignupResponse(
            status="verification_required",
            email=clean_email,
            delivery_mode="smtp",
            message=f"Verification code sent to {clean_email}. Check your Gmail inbox to activate your account.",
        )

    return SignupResponse(
        status="verification_required",
        email=clean_email,
        delivery_mode="smtp_unconfigured",
        message=(
            f"Email not sent yet for {clean_email} — save one sender SMTP_USER and Google App Password (SMTP_PASS) in .env once, then click Resend Code."
        ),
    )


@app.post("/api/auth/verify", response_model=AuthSessionResponse)
async def verify_email(
    payload: VerifyEmailRequest, request: Request, response: Response
) -> AuthSessionResponse:
    """Confirm 6-digit email verification code and issue an HttpOnly session cookie."""
    _enforce_auth_rate_limit(request)

    try:
        clean_email = validate_email_address(payload.email)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    ok, msg, user = database.verify_user_email_code(clean_email, payload.code)
    if not ok or not user:
        raise HTTPException(status_code=400, detail=msg)

    raw_token, csrf_token = database.create_session(user["id"])
    _set_session_cookie(response, request, raw_token)
    return AuthSessionResponse(
        authenticated=True,
        user=AuthUserOut(**user),
        csrf_token=csrf_token,
    )


@app.post("/api/auth/resend", response_model=SignupResponse)
async def resend_verification(payload: ResendCodeRequest, request: Request) -> SignupResponse:
    """Re-send a fresh verification code for an unverified account."""
    _enforce_auth_rate_limit(request)

    try:
        clean_email = validate_email_address(payload.email)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    user_row = database.get_user_by_email(clean_email)
    if not user_row or bool(user_row["email_verified"]):
        return SignupResponse(
            status="verification_required",
            email=clean_email,
            delivery_mode="smtp" if is_smtp_configured() else "smtp_unconfigured",
            message=f"If {clean_email} has an unverified registration, a fresh code has been prepared.",
        )

    code = generate_verification_code()
    database.store_verification_code(user_row["id"], code)
    try:
        delivery_mode, subject, _body = await asyncio.to_thread(
            send_signup_message, clean_email, user_row["name"], code
        )
    except Exception as exc:
        raise HTTPException(
            status_code=502,
            detail="Could not send verification email — check SMTP credentials",
        ) from exc

    audit_summary = (
        "Verification email resent via SMTP (code redacted)."
        if delivery_mode == "smtp"
        else "SMTP unconfigured — configure SMTP_USER and SMTP_PASS in .env to deliver email."
    )
    database.log_outbox_message(
        user_row["id"], clean_email, subject, audit_summary, delivery_mode
    )

    if delivery_mode == "smtp":
        return SignupResponse(
            status="verification_required",
            email=clean_email,
            delivery_mode="smtp",
            message=f"A new verification code was sent to {clean_email}.",
        )

    return SignupResponse(
        status="verification_required",
        email=clean_email,
        delivery_mode="smtp_unconfigured",
        message=(
            f"Email not sent yet for {clean_email} — save one sender SMTP_USER and Google App Password (SMTP_PASS) in .env once, then click Resend Code."
        ),
    )


@app.post("/api/auth/login", response_model=AuthSessionResponse)
async def login(
    payload: LoginRequest,
    request: Request,
    response: Response,
    x_turnstile_token: str | None = Header(default=None, alias="X-Turnstile-Token"),
) -> AuthSessionResponse:
    """Verify email/password with constant-time scrypt check and account lockout."""
    _enforce_auth_rate_limit(request)

    if is_turnstile_configured():
        ok_bot = await verify_turnstile_token(x_turnstile_token, _client_ip(request))
        if not ok_bot:
            raise HTTPException(status_code=403, detail="Bot verification failed")

    try:
        clean_email = validate_email_address(payload.email)
    except ValueError:
        raise HTTPException(status_code=401, detail="Invalid email or password")

    user_row = database.get_user_by_email(clean_email)
    if not user_row:
        # Run dummy scrypt verification to prevent timing side-channel email enumeration
        verify_password(payload.password, _DUMMY_PASSWORD_HASH)
        raise HTTPException(status_code=401, detail="Invalid email or password")

    if database.is_account_locked(user_row):
        raise HTTPException(
            status_code=429,
            detail="Account temporarily locked after multiple failed attempts — try again in 15 minutes",
        )

    if not verify_password(payload.password, user_row["password_hash"]):
        database.record_failed_login(user_row["id"])
        raise HTTPException(status_code=401, detail="Invalid email or password")

    if not bool(user_row["email_verified"]):
        return JSONResponse(
            status_code=403,
            content={
                "detail": "Please verify your email address before signing in",
                "code": "EMAIL_UNVERIFIED",
                "email": clean_email,
            },
        )

    database.reset_failed_logins(user_row["id"])
    raw_token, csrf_token = database.create_session(user_row["id"])
    _set_session_cookie(response, request, raw_token)
    public_user = database.get_user_by_id(user_row["id"])
    assert public_user is not None
    return AuthSessionResponse(
        authenticated=True,
        user=AuthUserOut(**public_user),
        csrf_token=csrf_token,
    )


@app.get("/api/auth/me", response_model=AuthSessionResponse)
async def current_session(
    lf_session: str | None = Cookie(default=None, alias=SESSION_COOKIE_NAME),
) -> AuthSessionResponse:
    """Return active authenticated session user and CSRF token."""
    sess = database.get_session_user(lf_session)
    if not sess:
        return AuthSessionResponse(authenticated=False, user=None, csrf_token=None)
    user, csrf_token = sess
    return AuthSessionResponse(
        authenticated=True,
        user=AuthUserOut(**user),
        csrf_token=csrf_token,
    )


@app.post("/api/auth/logout")
async def logout(
    response: Response,
    lf_session: str | None = Cookie(default=None, alias=SESSION_COOKIE_NAME),
    x_csrf_token: str | None = Header(default=None, alias="X-CSRF-Token"),
) -> dict[str, bool]:
    """Revoke server-side session and clear HttpOnly cookie."""
    sess = database.get_session_user(lf_session)
    if sess:
        _, expected_csrf = sess
        _verify_csrf(expected_csrf, x_csrf_token)
        database.delete_session(lf_session)
    response.delete_cookie(key=SESSION_COOKIE_NAME, path="/")
    return {"ok": True}


@app.put("/api/auth/profile", response_model=AuthUserOut)
async def update_profile(
    payload: ProfileUpdateRequest,
    lf_session: str | None = Cookie(default=None, alias=SESSION_COOKIE_NAME),
    x_csrf_token: str | None = Header(default=None, alias="X-CSRF-Token"),
) -> AuthUserOut:
    """Update authenticated user's display name, username, and profile photo."""
    user, expected_csrf = _require_session(lf_session)
    _verify_csrf(expected_csrf, x_csrf_token)

    try:
        clean_username = validate_username(payload.username)
        clean_avatar = validate_avatar_data_url(payload.avatar_url)
        updated = database.update_user_profile(
            user_id=user["id"],
            name=payload.name,
            username=clean_username,
            avatar_url=clean_avatar,
        )
    except ValueError as exc:
        msg = str(exc)
        status = 409 if "already taken" in msg.lower() else 400
        raise HTTPException(status_code=status, detail=msg) from exc

    return AuthUserOut(**updated)


@app.get("/api/auth/google/login")
async def google_oauth_login(request: Request) -> RedirectResponse:
    """Initiate Google OAuth 2.0 Authorization Code flow with PKCE and state nonce."""
    if not is_google_oauth_configured():
        raise HTTPException(
            status_code=503,
            detail=(
                "Google OAuth is not configured on this server. "
                "Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in .env to enable Continue with Google."
            ),
        )

    client_id = os.environ["GOOGLE_CLIENT_ID"].strip()
    redirect_uri = _resolve_google_redirect_uri(request)

    oauth_state = generate_token(24)
    code_verifier = generate_token(48)
    code_challenge = build_pkce_challenge(code_verifier)

    params = urllib.parse.urlencode(
        {
            "client_id": client_id,
            "redirect_uri": redirect_uri,
            "response_type": "code",
            "scope": "openid email profile",
            "state": oauth_state,
            "code_challenge": code_challenge,
            "code_challenge_method": "S256",
            "prompt": "select_account",
        }
    )
    redirect_resp = RedirectResponse(
        url=f"https://accounts.google.com/o/oauth2/v2/auth?{params}",
        status_code=302,
    )
    redirect_resp.set_cookie(
        key=OAUTH_STATE_COOKIE,
        value=json.dumps({"state": oauth_state, "verifier": code_verifier}),
        httponly=True,
        samesite="lax",
        secure=_cookie_secure(request),
        max_age=600,
        path="/",
    )
    return redirect_resp


@app.get("/api/auth/google/callback")
async def google_oauth_callback(
    request: Request,
    code: str | None = None,
    state: str | None = None,
    error: str | None = None,
    lf_oauth_state: str | None = Cookie(default=None, alias=OAUTH_STATE_COOKIE),
) -> RedirectResponse:
    """Validate OAuth state/PKCE, exchange Google code for verified profile, and create session."""
    if error:
        resp = RedirectResponse(url="/-home?oauth_error=cancelled", status_code=302)
        resp.delete_cookie(key=OAUTH_STATE_COOKIE, path="/")
        return resp
    if not code or not state or not lf_oauth_state:
        raise HTTPException(status_code=400, detail="Google sign-in failed or was cancelled")
    if not is_google_oauth_configured():
        raise HTTPException(status_code=503, detail="Google OAuth is not configured")

    try:
        stored = json.loads(lf_oauth_state)
        expected_state = str(stored["state"])
        code_verifier = str(stored["verifier"])
    except Exception as exc:
        raise HTTPException(status_code=400, detail="Invalid OAuth state") from exc

    if not hmac.compare_digest(expected_state, state):
        raise HTTPException(status_code=400, detail="OAuth state mismatch")

    client_id = os.environ["GOOGLE_CLIENT_ID"].strip()
    client_secret = os.environ["GOOGLE_CLIENT_SECRET"].strip()
    redirect_uri = _resolve_google_redirect_uri(request)

    async with httpx.AsyncClient(timeout=10.0) as client:
        token_resp = await client.post(
            "https://oauth2.googleapis.com/token",
            data={
                "code": code,
                "client_id": client_id,
                "client_secret": client_secret,
                "redirect_uri": redirect_uri,
                "grant_type": "authorization_code",
                "code_verifier": code_verifier,
            },
        )
        if token_resp.status_code != 200:
            raise HTTPException(status_code=400, detail="Failed to exchange Google code")
        access_token = token_resp.json().get("access_token")
        if not access_token:
            raise HTTPException(status_code=400, detail="Missing Google access token")

        profile_resp = await client.get(
            "https://openidconnect.googleapis.com/v1/userinfo",
            headers={"Authorization": f"Bearer {access_token}"},
        )
        if profile_resp.status_code != 200:
            raise HTTPException(status_code=400, detail="Could not retrieve Google profile")
        profile = profile_resp.json()

    if not profile.get("email_verified") or not profile.get("email") or not profile.get("sub"):
        raise HTTPException(status_code=400, detail="Google account email is not verified")

    try:
        user = database.upsert_google_user(
            name=str(profile.get("name") or profile["email"].split("@")[0]),
            email=str(profile["email"]),
            google_sub=str(profile["sub"]),
        )
    except ValueError:
        resp = RedirectResponse(url="/-home?oauth_error=account_mismatch", status_code=302)
        resp.delete_cookie(key=OAUTH_STATE_COOKIE, path="/")
        return resp
    raw_token, _ = database.create_session(user["id"])

    redirect_resp = RedirectResponse(url="/-home", status_code=302)
    redirect_resp.delete_cookie(key=OAUTH_STATE_COOKIE, path="/")
    _set_session_cookie(redirect_resp, request, raw_token)
    return redirect_resp


# User-scoped persisted ledger (SQLite)


@app.get("/api/ledger", response_model=IngestionResponse)
async def get_saved_ledger(
    lf_session: str | None = Cookie(default=None, alias=SESSION_COOKIE_NAME),
) -> IngestionResponse:
    """Load all persisted transactions, file history, and error logs for the user."""
    user, _ = _require_session(lf_session)
    tx_rows, q_rows = database.get_user_ledger(user["id"])
    files = [UploadedFileOut(**f) for f in database.get_user_upload_files(user["id"])]
    quarantine_models = [QuarantineRecord(**item) for item in q_rows]
    return _run_ingestion_analysis(tx_rows, quarantine_models, "Saved Ledger", files=files)


@app.post("/api/ledger/transactions", response_model=AnalyzeResponse)
async def add_saved_transaction(
    tx: TransactionIn,
    lf_session: str | None = Cookie(default=None, alias=SESSION_COOKIE_NAME),
    x_csrf_token: str | None = Header(default=None, alias="X-CSRF-Token"),
) -> AnalyzeResponse:
    """Persist a single validated transaction for the signed-in user and return updated analysis."""
    user, expected_csrf = _require_session(lf_session)
    _verify_csrf(expected_csrf, x_csrf_token)

    source_id = tx.source_id or "manual-entries"
    payload = tx.model_dump()
    payload["source_id"] = source_id
    database.save_user_transactions(user["id"], [payload], source_id=source_id)
    tx_rows, _ = database.get_user_ledger(user["id"])
    manual_count = sum(1 for r in tx_rows if r.get("source_id") == source_id)
    database.save_user_upload_file(user["id"], source_id, "Manual Entries", manual_count, 0)
    return analyze_transactions(FilterRequest(transactions=[TransactionIn(**r) for r in tx_rows]))


@app.patch("/api/ledger/files/{file_id}", response_model=UploadedFileOut)
async def toggle_saved_file(
    file_id: str,
    payload: FileToggleRequest,
    lf_session: str | None = Cookie(default=None, alias=SESSION_COOKIE_NAME),
    x_csrf_token: str | None = Header(default=None, alias="X-CSRF-Token"),
) -> UploadedFileOut:
    """Temporarily enable or pause an uploaded file for the signed-in user."""
    user, expected_csrf = _require_session(lf_session)
    _verify_csrf(expected_csrf, x_csrf_token)

    updated = database.set_user_upload_file_active(user["id"], file_id, payload.is_active)
    if not updated:
        raise HTTPException(status_code=404, detail="Uploaded file not found")
    return UploadedFileOut(**updated)


@app.delete("/api/ledger/files/{file_id}")
async def delete_saved_file(
    file_id: str,
    lf_session: str | None = Cookie(default=None, alias=SESSION_COOKIE_NAME),
    x_csrf_token: str | None = Header(default=None, alias="X-CSRF-Token"),
) -> dict[str, bool]:
    """Permanently delete a file history entry and all its rows for the signed-in user."""
    user, expected_csrf = _require_session(lf_session)
    _verify_csrf(expected_csrf, x_csrf_token)

    deleted = database.delete_user_upload_file(user["id"], file_id)
    if not deleted:
        raise HTTPException(status_code=404, detail="Uploaded file not found")
    return {"deleted": True}


@app.post("/api/ledger/import-sample", response_model=IngestionResponse)
async def import_sample_into_user_ledger(
    dataset: Literal["sales", "expenses"] = Query(default="sales"),
    lf_session: str | None = Cookie(default=None, alias=SESSION_COOKIE_NAME),
    x_csrf_token: str | None = Header(default=None, alias="X-CSRF-Token"),
) -> IngestionResponse:
    """Import a bundled sample preset into the signed-in user's SQLite ledger."""
    user, expected_csrf = _require_session(lf_session)
    _verify_csrf(expected_csrf, x_csrf_token)

    sample_path = SAMPLE_FILES[dataset]
    valid_rows, quarantine_log = ingest_file_path(sample_path)
    source_id = f"file-{uuid.uuid4().hex[:12]}"
    tagged_valid = [{**r, "id": r.get("id") or f"tx-{uuid.uuid4().hex[:12]}", "source_id": source_id} for r in valid_rows]
    tagged_q = [QuarantineRecord(**{**q.model_dump(), "source_id": source_id}) for q in quarantine_log]
    database.save_user_upload_file(user["id"], source_id, sample_path.name, len(tagged_valid), len(tagged_q))
    database.save_user_transactions(user["id"], tagged_valid, source_id=source_id)
    database.save_user_quarantine(user["id"], [q.model_dump() for q in tagged_q], source_id=source_id)

    all_tx, all_q = database.get_user_ledger(user["id"])
    files = [UploadedFileOut(**f) for f in database.get_user_upload_files(user["id"])]
    return _run_ingestion_analysis(
        all_tx, [QuarantineRecord(**item) for item in all_q], sample_path.name, source_id=source_id, files=files
    )


@app.delete("/api/ledger/transactions/{tx_id}")
async def delete_saved_transaction(
    tx_id: str,
    lf_session: str | None = Cookie(default=None, alias=SESSION_COOKIE_NAME),
    x_csrf_token: str | None = Header(default=None, alias="X-CSRF-Token"),
) -> dict[str, bool]:
    """Delete a single transaction strictly owned by the signed-in user."""
    user, expected_csrf = _require_session(lf_session)
    _verify_csrf(expected_csrf, x_csrf_token)

    deleted = database.delete_user_transaction(user["id"], tx_id)
    if not deleted:
        raise HTTPException(status_code=404, detail="Transaction not found")
    return {"deleted": True}


@app.delete("/api/ledger")
async def clear_saved_ledger(
    lf_session: str | None = Cookie(default=None, alias=SESSION_COOKIE_NAME),
    x_csrf_token: str | None = Header(default=None, alias="X-CSRF-Token"),
) -> dict[str, bool]:
    """Clear all transactions and error logs belonging to the signed-in user."""
    user, expected_csrf = _require_session(lf_session)
    _verify_csrf(expected_csrf, x_csrf_token)

    database.clear_user_ledger(user["id"])
    return {"cleared": True}


# Analysis, batch upload & CSV export


@app.get("/api/sample", response_model=IngestionResponse)
async def load_sample_data(
    dataset: Literal["sales", "expenses"] = Query(default="sales"),
) -> IngestionResponse:
    """Load a bundled sample dataset and return cleaned transactions + quarantine log."""
    sample_path = SAMPLE_FILES[dataset]
    if not sample_path.exists():
        raise HTTPException(status_code=404, detail=f"Sample file missing: {sample_path.name}")

    valid_rows, quarantine_log = ingest_file_path(sample_path)
    return _run_ingestion_analysis(valid_rows, quarantine_log, sample_path.name)


@app.post("/api/upload", response_model=IngestionResponse)
async def upload_ledger_file(
    file: UploadFile = File(...),
    lf_session: str | None = Cookie(default=None, alias=SESSION_COOKIE_NAME),
    x_csrf_token: str | None = Header(default=None, alias="X-CSRF-Token"),
) -> IngestionResponse:
    """Parse an uploaded .csv, .xlsx, or .json file, persisting when signed in."""
    filename = Path(file.filename or "upload.csv").name
    content = await file.read(MAX_UPLOAD_BYTES + 1)
    if len(content) > MAX_UPLOAD_BYTES:
        raise HTTPException(status_code=413, detail="Uploaded file exceeds 5 MB limit")

    try:
        valid_rows, quarantine_log = ingest_file_bytes(content, filename)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    source_id = f"file-{uuid.uuid4().hex[:12]}"
    uploaded_at = datetime.now(timezone.utc).isoformat()
    tagged_valid = [
        {**row, "id": row.get("id") or f"tx-{uuid.uuid4().hex[:12]}", "source_id": source_id}
        for row in valid_rows
    ]
    tagged_q = [
        QuarantineRecord(**{**q.model_dump(), "source_id": source_id})
        for q in quarantine_log
    ]

    sess = database.get_session_user(lf_session)
    if sess:
        user, expected_csrf = sess
        _verify_csrf(expected_csrf, x_csrf_token)
        if tagged_valid or tagged_q:
            database.save_user_upload_file(
                user["id"], source_id, filename, len(tagged_valid), len(tagged_q), uploaded_at
            )
            database.save_user_transactions(user["id"], tagged_valid, source_id=source_id)
            database.save_user_quarantine(user["id"], [q.model_dump() for q in tagged_q], source_id=source_id)
        all_tx, all_q = database.get_user_ledger(user["id"])
        files = [UploadedFileOut(**f) for f in database.get_user_upload_files(user["id"])]
        return _run_ingestion_analysis(
            all_tx, [QuarantineRecord(**item) for item in all_q], filename, source_id=source_id, files=files
        )

    guest_file = UploadedFileOut(
        id=source_id,
        filename=filename,
        valid_count=len(tagged_valid),
        quarantine_count=len(tagged_q),
        is_active=True,
        uploaded_at=uploaded_at,
    )
    return _run_ingestion_analysis(
        tagged_valid, tagged_q, filename, source_id=source_id, files=[guest_file] if (tagged_valid or tagged_q) else []
    )


async def _resolve_analysis(request: FilterRequest) -> AnalyzeResponse:
    """Run analysis with live or cached FX conversion when target_currency is set."""
    rates = None
    rates_source = "none"
    if request.target_currency:
        needs_fx = any(tx.currency != request.target_currency for tx in request.transactions)
        if needs_fx:
            rates, rates_source = await get_exchange_rates_async()
        else:
            rates_source = "same_currency"
    return analyze_transactions(request, rates_per_usd=rates, rates_source=rates_source)


@app.get("/api/currencies")
async def list_world_currencies(response: Response) -> dict[str, Any]:
    """Return all supported ISO 4217 world currencies for display and entry selectors."""
    _, rates_source = get_cached_rates()
    response.headers["Cache-Control"] = "public, max-age=3600"
    return {"currencies": WORLD_CURRENCIES, "rates_source": rates_source}


@app.post("/api/analyze", response_model=AnalyzeResponse)
async def analyze_ledger(request: FilterRequest) -> AnalyzeResponse:
    """Run higher-order filtering, sequence analytics, and currency conversion."""
    return await _resolve_analysis(request)


@app.post("/api/export")
async def export_cleaned_csv(request: FilterRequest) -> StreamingResponse:
    """Stream filtered transactions as cleaned_ledger.csv with CSV injection protection."""
    analysis = await _resolve_analysis(request)

    buffer = io.StringIO()
    writer = csv.DictWriter(
        buffer, fieldnames=EXPORT_FIELDS, extrasaction="ignore", lineterminator="\n"
    )
    writer.writeheader()
    for tx in analysis.transactions:
        row = tx.model_dump()
        row["id"] = sanitize_csv_cell(row["id"])
        row["description"] = sanitize_csv_cell(row["description"])
        row["category"] = sanitize_csv_cell(row["category"])
        row["channel"] = sanitize_csv_cell(row["channel"])
        row["anomaly_reason"] = sanitize_csv_cell(row["anomaly_reason"] or "")
        writer.writerow(row)

    csv_bytes = io.BytesIO(buffer.getvalue().encode("utf-8"))
    return StreamingResponse(
        csv_bytes,
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": 'attachment; filename="cleaned_ledger.csv"'},
    )
