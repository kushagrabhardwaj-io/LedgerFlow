"""Security utilities: scrypt hashing, CSPRNG tokens, rate limiting, and email delivery."""

from __future__ import annotations

import base64
import hashlib
import hmac
import html
import os
import re
import secrets
import smtplib
import ssl
import threading
import time
from collections import defaultdict, deque
from email.message import EmailMessage
from pathlib import Path

from cryptography.hazmat.primitives.ciphers.aead import AESGCM
import httpx

ENC_PREFIX = "enc:v1:"
BLOCKED_BOT_AGENTS = (
    "gptbot",
    "chatgpt-user",
    "oai-searchbot",
    "claudebot",
    "claude-web",
    "anthropic-ai",
    "ccbot",
    "bytespider",
    "perplexitybot",
    "google-extended",
    "omgilibot",
    "diffbot",
    "scrapy",
    "httrack",
    "sqlmap",
    "nikto",
    "masscan",
    "zgrab",
)

_ENV_FILE = Path(__file__).resolve().parent.parent / ".env"

PASSWORD_MIN_LEN = 8
PASSWORD_MAX_LEN = 128
EMAIL_REGEX = re.compile(r"^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$")
USERNAME_REGEX = re.compile(r"^[a-z0-9][a-z0-9._-]{2,29}$")
MAX_AVATAR_DATA_CHARS = 400_000
ALLOWED_AVATAR_PREFIXES = (
    "data:image/png;base64,",
    "data:image/jpeg;base64,",
    "data:image/webp;base64,",
)


def sanitize_display_name(name: str) -> str:
    """Strip control characters and collapse excess whitespace in display names."""
    cleaned = "".join(ch for ch in name if ch >= " " and ch != "\x7f")
    return " ".join(cleaned.split())


def validate_username(username: str | None) -> str | None:
    """Normalize and validate an optional handle (3-30 chars: a-z, 0-9, ., _, -)."""
    if username is None:
        return None
    cleaned = username.strip().lstrip("@").lower()
    if not cleaned:
        return None
    if not USERNAME_REGEX.match(cleaned):
        raise ValueError(
            "Username must be 3-30 characters starting with a letter or number (letters, numbers, ., _, -)"
        )
    return cleaned


def validate_avatar_data_url(avatar_url: str | None) -> str | None:
    """Validate raster avatar data URLs (PNG/JPEG/WebP magic bytes) to prevent SVG/XSS injection."""
    if avatar_url is None:
        return None
    cleaned = avatar_url.strip()
    if not cleaned:
        return None
    if len(cleaned) > MAX_AVATAR_DATA_CHARS:
        raise ValueError("Profile photo is too large (max ~300 KB)")

    matched_prefix = next((p for p in ALLOWED_AVATAR_PREFIXES if cleaned.startswith(p)), None)
    if not matched_prefix:
        raise ValueError("Profile photo must be a PNG, JPEG, or WebP image")

    b64_payload = cleaned[len(matched_prefix) :]
    try:
        raw_bytes = base64.b64decode(b64_payload, validate=True)
    except Exception as exc:
        raise ValueError("Invalid profile photo encoding") from exc

    if matched_prefix == "data:image/png;base64," and not raw_bytes.startswith(b"\x89PNG\r\n\x1a\n"):
        raise ValueError("Corrupted PNG image")
    if matched_prefix == "data:image/jpeg;base64," and not raw_bytes.startswith(b"\xff\xd8\xff"):
        raise ValueError("Corrupted JPEG image")
    if matched_prefix == "data:image/webp;base64," and not (
        len(raw_bytes) >= 12 and raw_bytes[:4] == b"RIFF" and raw_bytes[8:12] == b"WEBP"
    ):
        raise ValueError("Corrupted WebP image")

    return f"{matched_prefix}{b64_payload}"


def validate_email_address(email: str) -> str:
    """Normalize and strictly validate an email address."""
    cleaned = email.strip().lower()
    if len(cleaned) > 254 or not EMAIL_REGEX.match(cleaned):
        raise ValueError("Enter a valid email address")
    return cleaned


def validate_password_strength(password: str) -> str:
    """Enforce strong password rules against brute-force and CPU-exhaustion attacks."""
    if len(password) < PASSWORD_MIN_LEN:
        raise ValueError(f"Password must be at least {PASSWORD_MIN_LEN} characters")
    if len(password.encode("utf-8")) > PASSWORD_MAX_LEN:
        raise ValueError(f"Password must be at most {PASSWORD_MAX_LEN} characters")
    if not any(ch.isupper() for ch in password):
        raise ValueError("Password must include at least one uppercase letter")
    if not any(ch.islower() for ch in password):
        raise ValueError("Password must include at least one lowercase letter")
    if not any(ch.isdigit() for ch in password):
        raise ValueError("Password must include at least one number")
    if not any(not ch.isalnum() for ch in password):
        raise ValueError("Password must include at least one special character")
    return password


def hash_password(password: str) -> str:
    """Hash a password using memory-hard scrypt with a unique random 16-byte salt."""
    salt = secrets.token_bytes(16)
    digest = hashlib.scrypt(
        password.encode("utf-8"),
        salt=salt,
        n=16384,
        r=8,
        p=1,
        maxmem=32 * 1024 * 1024,
    )
    return f"scrypt$16384$8$1${base64.b64encode(salt).decode('ascii')}${base64.b64encode(digest).decode('ascii')}"


def verify_password(password: str, stored_hash: str | None) -> bool:
    """Verify a candidate password against a stored scrypt hash in constant time."""
    if not stored_hash or not stored_hash.startswith("scrypt$"):
        return False
    try:
        _, n_str, r_str, p_str, salt_b64, digest_b64 = stored_hash.split("$", 5)
        salt = base64.b64decode(salt_b64.encode("ascii"))
        expected = base64.b64decode(digest_b64.encode("ascii"))
        actual = hashlib.scrypt(
            password.encode("utf-8"),
            salt=salt,
            n=int(n_str),
            r=int(r_str),
            p=int(p_str),
            maxmem=32 * 1024 * 1024,
        )
        return hmac.compare_digest(actual, expected)
    except Exception:
        return False


def generate_token(nbytes: int = 32) -> str:
    """Generate a cryptographically random URL-safe token."""
    return secrets.token_urlsafe(nbytes)


def hash_token(raw_token: str) -> str:
    """Hash session tokens and OTP codes before database storage."""
    return hashlib.sha256(raw_token.encode("utf-8")).hexdigest()


def _derive_encryption_key() -> bytes | None:
    """Derive a 32-byte AES-256 key from LEDGERFLOW_ENCRYPTION_KEY when configured."""
    raw = os.environ.get("LEDGERFLOW_ENCRYPTION_KEY", "").strip()
    if not raw:
        return None
    return hashlib.sha256(f"ledgerflow:aes256gcm:v1:{raw}".encode("utf-8")).digest()


def is_encryption_enabled() -> bool:
    """Return True when field-level AES-256-GCM encryption is configured."""
    return _derive_encryption_key() is not None


def encrypt_field(value: str | None) -> str | None:
    """Encrypt sensitive text using AES-256-GCM with a random 96-bit nonce."""
    if value is None or value == "" or value.startswith(ENC_PREFIX):
        return value
    key = _derive_encryption_key()
    if key is None:
        return value
    nonce = secrets.token_bytes(12)
    ciphertext = AESGCM(key).encrypt(nonce, value.encode("utf-8"), None)
    return (
        f"{ENC_PREFIX}"
        f"{base64.urlsafe_b64encode(nonce).decode('ascii')}:"
        f"{base64.urlsafe_b64encode(ciphertext).decode('ascii')}"
    )


def decrypt_field(value: str | None) -> str | None:
    """Decrypt enc:v1 AES-256-GCM payloads, passing through legacy plaintext rows."""
    if value is None or not value.startswith(ENC_PREFIX):
        return value
    key = _derive_encryption_key()
    if key is None:
        raise RuntimeError("LEDGERFLOW_ENCRYPTION_KEY is required to decrypt stored records")
    parts = value.split(":", 3)
    if len(parts) != 4:
        raise ValueError("Malformed encrypted field envelope")
    nonce = base64.urlsafe_b64decode(parts[2].encode("ascii"))
    ciphertext = base64.urlsafe_b64decode(parts[3].encode("ascii"))
    plaintext = AESGCM(key).decrypt(nonce, ciphertext, None)
    return plaintext.decode("utf-8")


def is_blocked_bot_agent(user_agent: str | None) -> bool:
    """Identify AI/chatbot crawlers and automated vulnerability scanners."""
    if not user_agent:
        return False
    lowered = user_agent.lower()
    return any(token in lowered for token in BLOCKED_BOT_AGENTS)


def is_turnstile_configured() -> bool:
    """Return True when Cloudflare Turnstile server-side verification is enabled."""
    return bool(os.environ.get("TURNSTILE_SECRET_KEY", "").strip())


async def verify_turnstile_token(token: str | None, remote_ip: str | None = None) -> bool:
    """Verify a Cloudflare Turnstile token against Siteverify when configured."""
    secret = os.environ.get("TURNSTILE_SECRET_KEY", "").strip()
    if not secret:
        return True
    if not token or not token.strip():
        return False
    form_data = {"secret": secret, "response": token.strip()}
    if remote_ip and remote_ip != "unknown":
        form_data["remoteip"] = remote_ip
    try:
        async with httpx.AsyncClient(timeout=5.0) as client:
            resp = await client.post(
                "https://challenges.cloudflare.com/turnstile/v0/siteverify",
                data=form_data,
            )
            if resp.status_code != 200:
                return False
            data = resp.json()
            return bool(data.get("success", False))
    except Exception:
        return False


def generate_verification_code() -> str:
    """Generate a zero-padded 6-digit numeric email verification code."""
    return f"{secrets.randbelow(1_000_000):06d}"


def build_pkce_challenge(verifier: str) -> str:
    """Compute an S256 PKCE code challenge for OAuth 2.0 authorization."""
    digest = hashlib.sha256(verifier.encode("ascii")).digest()
    return base64.urlsafe_b64encode(digest).rstrip(b"=").decode("ascii")


def sanitize_csv_cell(value: object) -> str:
    """Neutralize spreadsheet formula payloads (including whitespace-prefixed) for CSV safety."""
    text = "" if value is None else str(value)
    stripped = text.lstrip(" \t\r\n")
    if text and (
        text[0] in ("=", "+", "-", "@", "\t", "\r", "\n")
        or (stripped and stripped[0] in ("=", "+", "-", "@"))
    ):
        return f"'{text}"
    return text


def _get_mail_setting(name: str, default: str = "") -> str:
    """Read SMTP setting from process env first, falling back to live .env values."""
    direct = os.environ.get(name)
    if direct is not None and direct.strip():
        return direct.strip()
    if os.environ.get("LEDGERFLOW_SKIP_DOTENV", "").strip() == "1":
        return default
    if _ENV_FILE.exists():
        try:
            from dotenv import dotenv_values

            file_val = (dotenv_values(_ENV_FILE).get(name) or "").strip()
            if file_val:
                return file_val
        except ImportError:
            pass
    return default


def is_smtp_configured() -> bool:
    """Return True when usable outbound SMTP configuration is present."""
    host = _get_mail_setting("SMTP_HOST").lower()
    user = _get_mail_setting("SMTP_USER")
    password = _get_mail_setting("SMTP_PASS")
    if not host:
        return bool(user and password)
    if host == "smtp.gmail.com" and (not user or not password):
        return False
    return True


def is_google_oauth_configured() -> bool:
    """Return True when Google OAuth client credentials are set."""
    return bool(
        os.environ.get("GOOGLE_CLIENT_ID", "").strip()
        and os.environ.get("GOOGLE_CLIENT_SECRET", "").strip()
    )


def send_signup_message(recipient: str, name: str, code: str) -> tuple[str, str, str]:
    """Send signup verification code via SMTP (Gmail-ready), never returning codes to HTTP clients."""
    recipient = recipient.replace("\r", "").replace("\n", "").replace("\x00", "").strip()
    clean_name = sanitize_display_name(name) or "there"
    subject = "Your LedgerFlow verification code"
    body = (
        f"Hi {clean_name},\n\n"
        f"Your LedgerFlow verification code is: {code}\n\n"
        f"Enter this code within 15 minutes to verify your account.\n"
        f"If you did not request this signup, you can safely ignore this email."
    )

    if not is_smtp_configured():
        return "smtp_unconfigured", subject, body

    smtp_user = _get_mail_setting("SMTP_USER").replace("\r", "").replace("\n", "").replace("\x00", "")
    smtp_pass = _get_mail_setting("SMTP_PASS")
    smtp_host = _get_mail_setting("SMTP_HOST", "smtp.gmail.com")
    try:
        smtp_port = int(_get_mail_setting("SMTP_PORT", "587") or "587")
    except ValueError as exc:
        raise ValueError("Invalid SMTP_PORT configuration") from exc
    if not (1 <= smtp_port <= 65535):
        raise ValueError("SMTP_PORT must be between 1 and 65535")
    if smtp_host.lower() == "smtp.gmail.com":
        smtp_pass = smtp_pass.replace(" ", "")

    configured_from = _get_mail_setting("SMTP_FROM").replace("\r", "").replace("\n", "").replace("\x00", "")
    if smtp_host.lower() == "smtp.gmail.com" and (
        not configured_from or configured_from.endswith(".local")
    ):
        smtp_from = smtp_user
    else:
        smtp_from = configured_from or smtp_user or "no-reply@ledgerflow.local"

    escaped_name = html.escape(clean_name)
    escaped_code = html.escape(code)
    html_body = (
        '<div style="font-family:Arial,sans-serif;max-width:460px;margin:0 auto;padding:24px;">'
        '<h2 style="margin:0 0 12px;font-size:20px;color:#0b1220;">Verify your LedgerFlow account</h2>'
        f'<p style="margin:0 0 16px;color:#374151;font-size:14px;">Hi {escaped_name},</p>'
        '<p style="margin:0 0 12px;color:#374151;font-size:14px;">'
        "Enter this verification code to complete your sign-up:</p>"
        '<div style="background:#eef1f5;border-radius:10px;padding:16px;text-align:center;'
        'font-family:monospace;font-size:28px;font-weight:700;letter-spacing:6px;color:#0b1220;">'
        f"{escaped_code}</div>"
        '<p style="margin:16px 0 0;color:#5b6577;font-size:12px;">'
        "This code expires in 15 minutes. If you did not sign up, ignore this email.</p></div>"
    )

    msg = EmailMessage()
    msg["Subject"] = subject
    msg["From"] = smtp_from
    msg["To"] = recipient
    msg.set_content(body)
    msg.add_alternative(html_body, subtype="html")

    tls_context = ssl.create_default_context()
    if smtp_port == 465:
        with smtplib.SMTP_SSL(
            smtp_host, smtp_port, timeout=12, context=tls_context
        ) as client:
            if smtp_user and smtp_pass:
                client.login(smtp_user, smtp_pass)
            client.send_message(msg)
    else:
        with smtplib.SMTP(smtp_host, smtp_port, timeout=12) as client:
            client.ehlo()
            client.starttls(context=tls_context)
            client.ehlo()
            if smtp_user and smtp_pass:
                client.login(smtp_user, smtp_pass)
            client.send_message(msg)

    return "smtp", subject, body


class SlidingWindowRateLimiter:
    """Thread-safe bounded per-key sliding window rate limiter."""

    def __init__(
        self, max_requests: int = 20, window_seconds: int = 60, max_keys: int = 5000
    ) -> None:
        self.max_requests = max_requests
        self.window_seconds = window_seconds
        self.max_keys = max_keys
        self._hits: dict[str, deque[float]] = defaultdict(deque)
        self._lock = threading.Lock()

    def _evict_if_full(self, cutoff: float) -> None:
        if len(self._hits) < self.max_keys:
            return
        stale_keys = [
            k for k, timestamps in self._hits.items()
            if not timestamps or timestamps[-1] < cutoff
        ]
        for k in stale_keys:
            del self._hits[k]
        while len(self._hits) >= self.max_keys:
            oldest_key = next(iter(self._hits))
            del self._hits[oldest_key]

    def check(self, key: str) -> bool:
        """Record a hit and return False once the window limit is reached."""
        now = time.monotonic()
        cutoff = now - self.window_seconds
        with self._lock:
            if key not in self._hits:
                self._evict_if_full(cutoff)
            bucket = self._hits[key]
            while bucket and bucket[0] < cutoff:
                bucket.popleft()
            if len(bucket) >= self.max_requests:
                return False
            bucket.append(now)
            return True

    def reset(self) -> None:
        """Clear stored counters (primarily for unit tests)."""
        with self._lock:
            self._hits.clear()
