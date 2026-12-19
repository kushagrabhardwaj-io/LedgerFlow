"""Parameterized SQLite persistence layer for users, sessions, and user-scoped ledgers."""

from __future__ import annotations

import json
import math
import os
import sqlite3
import uuid
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Iterator

import hmac
from backend.security import decrypt_field, encrypt_field, generate_token, hash_token

DEFAULT_DB_PATH = Path(__file__).resolve().parent.parent / "data" / "ledgerflow.db"

SESSION_TTL_HOURS = 24 * 7
LOCKOUT_THRESHOLD = 5
LOCKOUT_MINUTES = 15
VERIFICATION_TTL_MINUTES = 15
MAX_VERIFICATION_ATTEMPTS = 5


def _utc_now() -> datetime:
    """Return current timezone-aware UTC datetime."""
    return datetime.now(timezone.utc)


def _get_db_path() -> Path:
    """Resolve the active SQLite database path from environment or default."""
    override = os.environ.get("LEDGERFLOW_DB_PATH", "").strip()
    path = Path(override) if override else DEFAULT_DB_PATH
    path.parent.mkdir(parents=True, exist_ok=True)
    return path


@contextmanager
def _connect() -> Iterator[sqlite3.Connection]:
    """Open a foreign-key-enforced SQLite connection with automatic commit/close."""
    conn = sqlite3.connect(str(_get_db_path()), timeout=10.0)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    conn.execute("PRAGMA journal_mode = WAL")
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def init_db() -> None:
    """Create database tables and indexes if they do not exist."""
    with _connect() as conn:
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS users (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                username TEXT UNIQUE COLLATE NOCASE,
                avatar_url TEXT,
                email TEXT NOT NULL UNIQUE COLLATE NOCASE,
                password_hash TEXT,
                auth_provider TEXT NOT NULL DEFAULT 'email',
                google_sub TEXT UNIQUE,
                accepted_terms INTEGER NOT NULL DEFAULT 0,
                accepted_terms_at TEXT,
                email_verified INTEGER NOT NULL DEFAULT 0,
                failed_attempts INTEGER NOT NULL DEFAULT 0,
                locked_until TEXT,
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS sessions (
                token_hash TEXT PRIMARY KEY,
                user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                csrf_token TEXT NOT NULL,
                created_at TEXT NOT NULL,
                expires_at TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);

            CREATE TABLE IF NOT EXISTS email_verifications (
                user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
                code_hash TEXT NOT NULL,
                expires_at TEXT NOT NULL,
                attempts INTEGER NOT NULL DEFAULT 0
            );

            CREATE TABLE IF NOT EXISTS email_outbox (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                recipient TEXT NOT NULL,
                subject TEXT NOT NULL,
                body TEXT NOT NULL,
                delivery_status TEXT NOT NULL,
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS transactions (
                id TEXT NOT NULL,
                user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                date TEXT NOT NULL,
                description TEXT NOT NULL,
                category TEXT NOT NULL,
                channel TEXT NOT NULL,
                type TEXT NOT NULL,
                currency TEXT NOT NULL DEFAULT 'USD',
                amount REAL NOT NULL,
                created_at TEXT NOT NULL,
                PRIMARY KEY (user_id, id)
            );
            CREATE INDEX IF NOT EXISTS idx_tx_user_date ON transactions(user_id, date);

            CREATE TABLE IF NOT EXISTS quarantine_logs (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                source_id TEXT,
                line_number INTEGER NOT NULL,
                source TEXT,
                reason TEXT NOT NULL,
                raw_value TEXT NOT NULL,
                created_at TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_q_user ON quarantine_logs(user_id);

            CREATE TABLE IF NOT EXISTS upload_files (
                id TEXT NOT NULL,
                user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                filename TEXT NOT NULL,
                valid_count INTEGER NOT NULL DEFAULT 0,
                quarantine_count INTEGER NOT NULL DEFAULT 0,
                is_active INTEGER NOT NULL DEFAULT 1,
                uploaded_at TEXT NOT NULL,
                PRIMARY KEY (user_id, id)
            );
            CREATE INDEX IF NOT EXISTS idx_upload_files_user ON upload_files(user_id, uploaded_at DESC);
            """
        )
        _ensure_user_profile_columns(conn)
        _ensure_ledger_source_columns(conn)


def _ensure_ledger_source_columns(conn: sqlite3.Connection) -> None:
    """Add source_id column to transactions and quarantine_logs when missing."""
    tx_cols = {row["name"] for row in conn.execute("PRAGMA table_info(transactions)").fetchall()}
    if "source_id" not in tx_cols:
        conn.execute("ALTER TABLE transactions ADD COLUMN source_id TEXT")
    q_cols = {row["name"] for row in conn.execute("PRAGMA table_info(quarantine_logs)").fetchall()}
    if "source_id" not in q_cols:
        conn.execute("ALTER TABLE quarantine_logs ADD COLUMN source_id TEXT")


def _ensure_user_profile_columns(conn: sqlite3.Connection) -> None:
    """Add username and avatar_url columns on existing user tables if missing."""
    cols = {row["name"] for row in conn.execute("PRAGMA table_info(users)").fetchall()}
    if "username" not in cols:
        conn.execute("ALTER TABLE users ADD COLUMN username TEXT")
    if "avatar_url" not in cols:
        conn.execute("ALTER TABLE users ADD COLUMN avatar_url TEXT")
    conn.execute(
        "CREATE UNIQUE INDEX IF NOT EXISTS idx_users_username ON users(username COLLATE NOCASE) WHERE username IS NOT NULL"
    )


def _row_to_public_user(row: sqlite3.Row) -> dict[str, Any]:
    """Strip sensitive fields from a user row before returning to API layers."""
    keys = row.keys()
    return {
        "id": row["id"],
        "name": row["name"],
        "username": row["username"] if "username" in keys else None,
        "avatar_url": row["avatar_url"] if "avatar_url" in keys else None,
        "email": row["email"],
        "auth_provider": row["auth_provider"],
        "email_verified": bool(row["email_verified"]),
        "accepted_terms": bool(row["accepted_terms"]),
        "created_at": row["created_at"],
    }


def update_user_profile(
    user_id: str,
    name: str,
    username: str | None,
    avatar_url: str | None,
) -> dict[str, Any]:
    """Persist display name, unique username, and avatar data URL for a user."""
    with _connect() as conn:
        _ensure_user_profile_columns(conn)
        try:
            conn.execute(
                """
                UPDATE users
                SET name = ?, username = ?, avatar_url = ?
                WHERE id = ?
                """,
                (name.strip(), username, avatar_url, user_id),
            )
        except sqlite3.IntegrityError as exc:
            raise ValueError("This username is already taken") from exc
        row = conn.execute("SELECT * FROM users WHERE id = ?", (user_id,)).fetchone()
        assert row is not None
        return _row_to_public_user(row)


def get_user_by_email(email: str) -> sqlite3.Row | None:
    """Fetch full user record by case-insensitive email."""
    with _connect() as conn:
        return conn.execute(
            "SELECT * FROM users WHERE email = ?",
            (email.strip().lower(),),
        ).fetchone()


def get_user_by_id(user_id: str) -> dict[str, Any] | None:
    """Fetch public user metadata by ID."""
    with _connect() as conn:
        row = conn.execute("SELECT * FROM users WHERE id = ?", (user_id,)).fetchone()
        return _row_to_public_user(row) if row else None


def create_email_user(
    name: str, email: str, password_hash: str, accepted_terms: bool
) -> dict[str, Any]:
    """Insert a new email-registered user with Terms acceptance metadata."""
    now = _utc_now().isoformat()
    user_id = str(uuid.uuid4())
    normalized_email = email.strip().lower()
    with _connect() as conn:
        conn.execute(
            """
            INSERT INTO users (
                id, name, email, password_hash, auth_provider,
                accepted_terms, accepted_terms_at, email_verified, created_at
            ) VALUES (?, ?, ?, ?, 'email', ?, ?, 0, ?)
            """,
            (
                user_id,
                name.strip(),
                normalized_email,
                password_hash,
                1 if accepted_terms else 0,
                now if accepted_terms else None,
                now,
            ),
        )
        row = conn.execute("SELECT * FROM users WHERE id = ?", (user_id,)).fetchone()
        assert row is not None
        return _row_to_public_user(row)


def ensure_composite_transactions_pk() -> None:
    """Migrate legacy single-column transaction PKs to composite (user_id, id)."""
    with _connect() as conn:
        _migrate_transactions_pk_if_needed(conn)


def _migrate_transactions_pk_if_needed(conn: Any) -> None:
    col_info = conn.execute("PRAGMA table_info(transactions)").fetchall()
    pk_cols = {row["name"] for row in col_info if row["pk"] > 0}
    if not pk_cols or pk_cols == {"user_id", "id"}:
        return
    had_source_id = any(row["name"] == "source_id" for row in col_info)
    conn.execute("ALTER TABLE transactions RENAME TO transactions_legacy")
    conn.execute(
        """
        CREATE TABLE transactions (
            id TEXT NOT NULL,
            user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            source_id TEXT,
            date TEXT NOT NULL,
            description TEXT NOT NULL,
            category TEXT NOT NULL,
            channel TEXT NOT NULL,
            type TEXT NOT NULL,
            currency TEXT NOT NULL DEFAULT 'USD',
            amount REAL NOT NULL,
            created_at TEXT NOT NULL,
            PRIMARY KEY (user_id, id)
        )
        """
    )
    if had_source_id:
        conn.execute(
            """
            INSERT INTO transactions (
                id, user_id, source_id, date, description, category, channel, type, currency, amount, created_at
            )
            SELECT id, user_id, source_id, date, description, category, channel, type, currency, amount, created_at
            FROM transactions_legacy
            """
        )
    else:
        conn.execute(
            """
            INSERT INTO transactions (
                id, user_id, source_id, date, description, category, channel, type, currency, amount, created_at
            )
            SELECT id, user_id, NULL, date, description, category, channel, type, currency, amount, created_at
            FROM transactions_legacy
            """
        )
    conn.execute("DROP TABLE transactions_legacy")
    conn.execute("CREATE INDEX IF NOT EXISTS idx_tx_user_date ON transactions(user_id, date)")


def update_unverified_user(user_id: str, name: str, password_hash: str) -> None:
    """Update registration details when re-signing up an unverified email."""
    with _connect() as conn:
        conn.execute(
            """
            UPDATE users
            SET name = ?, password_hash = ?
            WHERE id = ? AND email_verified = 0
            """,
            (name.strip(), password_hash, user_id),
        )


def upsert_google_user(name: str, email: str, google_sub: str) -> dict[str, Any]:
    """Create or link a Google OAuth account."""
    now = _utc_now().isoformat()
    normalized_email = email.strip().lower()
    with _connect() as conn:
        existing = conn.execute(
            "SELECT * FROM users WHERE google_sub = ? OR email = ?",
            (google_sub, normalized_email),
        ).fetchone()
        if existing:
            if existing["google_sub"] and existing["google_sub"] != google_sub:
                raise ValueError("Google account mismatch for this email")
            # Clear any unverified password to prevent pre-hijacking via unverified signup.
            conn.execute(
                """
                UPDATE users
                SET name = ?,
                    google_sub = ?,
                    password_hash = CASE WHEN email_verified = 0 THEN NULL ELSE password_hash END,
                    email_verified = 1,
                    accepted_terms = 1,
                    accepted_terms_at = COALESCE(accepted_terms_at, ?)
                WHERE id = ?
                """,
                (name.strip(), google_sub, now, existing["id"]),
            )
            updated = conn.execute(
                "SELECT * FROM users WHERE id = ?", (existing["id"],)
            ).fetchone()
            assert updated is not None
            return _row_to_public_user(updated)

        user_id = str(uuid.uuid4())
        conn.execute(
            """
            INSERT INTO users (
                id, name, email, password_hash, auth_provider, google_sub,
                accepted_terms, accepted_terms_at, email_verified, created_at
            ) VALUES (?, ?, ?, NULL, 'google', ?, 1, ?, 1, ?)
            """,
            (user_id, name.strip(), normalized_email, google_sub, now, now),
        )
        created = conn.execute("SELECT * FROM users WHERE id = ?", (user_id,)).fetchone()
        assert created is not None
        return _row_to_public_user(created)


def store_verification_code(user_id: str, code: str) -> None:
    """Save a hashed 6-digit email verification code with 15-minute expiry."""
    now = _utc_now()
    expires_at = (now + timedelta(minutes=VERIFICATION_TTL_MINUTES)).isoformat()
    code_hash = hash_token(code)
    with _connect() as conn:
        conn.execute(
            "DELETE FROM email_verifications WHERE expires_at < ?", (now.isoformat(),)
        )
        conn.execute(
            """
            INSERT INTO email_verifications (user_id, code_hash, expires_at, attempts)
            VALUES (?, ?, ?, 0)
            ON CONFLICT(user_id) DO UPDATE SET
                code_hash = excluded.code_hash,
                expires_at = excluded.expires_at,
                attempts = 0
            """,
            (user_id, code_hash, expires_at),
        )


def log_outbox_message(
    user_id: str, recipient: str, subject: str, body: str, delivery_status: str
) -> None:
    """Record outbound welcome/verification messages for audit and local preview."""
    now = _utc_now().isoformat()
    with _connect() as conn:
        conn.execute(
            """
            INSERT INTO email_outbox (user_id, recipient, subject, body, delivery_status, created_at)
            VALUES (?, ?, ?, ?, ?, ?)
            """,
            (
                user_id,
                encrypt_field(recipient),
                subject,
                encrypt_field(body),
                delivery_status,
                now,
            ),
        )


def verify_user_email_code(email: str, code: str) -> tuple[bool, str, dict[str, Any] | None]:
    """Check a 6-digit code in constant time with attempt limits and expiry."""
    with _connect() as conn:
        user = conn.execute(
            "SELECT * FROM users WHERE email = ?", (email.strip().lower(),)
        ).fetchone()
        if not user:
            return False, "Invalid verification code or email", None

        verif = conn.execute(
            "SELECT * FROM email_verifications WHERE user_id = ?", (user["id"],)
        ).fetchone()
        if not verif:
            return False, "No active verification code — request a new one", None

        if verif["attempts"] >= MAX_VERIFICATION_ATTEMPTS:
            return False, "Too many wrong attempts — request a new code", None

        if datetime.fromisoformat(verif["expires_at"]) < _utc_now():
            return False, "Verification code expired — request a new one", None

        if not hmac.compare_digest(hash_token(code.strip()), verif["code_hash"]):
            conn.execute(
                "UPDATE email_verifications SET attempts = attempts + 1 WHERE user_id = ?",
                (user["id"],),
            )
            return False, "Invalid verification code", None

        conn.execute(
            "UPDATE users SET email_verified = 1, failed_attempts = 0, locked_until = NULL WHERE id = ?",
            (user["id"],),
        )
        conn.execute("DELETE FROM email_verifications WHERE user_id = ?", (user["id"],))
        updated = conn.execute("SELECT * FROM users WHERE id = ?", (user["id"],)).fetchone()
        assert updated is not None
        return True, "Account verified", _row_to_public_user(updated)


def is_account_locked(user: sqlite3.Row) -> bool:
    """Return True if an account is currently in a failed-login lockout window."""
    locked_until = user["locked_until"]
    if not locked_until:
        return False
    return datetime.fromisoformat(locked_until) > _utc_now()


def record_failed_login(user_id: str) -> None:
    """Increment failed login counter and enforce temporary lockout after threshold."""
    with _connect() as conn:
        row = conn.execute(
            "SELECT failed_attempts FROM users WHERE id = ?", (user_id,)
        ).fetchone()
        if not row:
            return
        attempts = int(row["failed_attempts"]) + 1
        locked_until = (
            (_utc_now() + timedelta(minutes=LOCKOUT_MINUTES)).isoformat()
            if attempts >= LOCKOUT_THRESHOLD
            else None
        )
        conn.execute(
            "UPDATE users SET failed_attempts = ?, locked_until = ? WHERE id = ?",
            (attempts, locked_until, user_id),
        )


def reset_failed_logins(user_id: str) -> None:
    """Clear failed login attempts upon successful authentication."""
    with _connect() as conn:
        conn.execute(
            "UPDATE users SET failed_attempts = 0, locked_until = NULL WHERE id = ?",
            (user_id,),
        )


def create_session(user_id: str) -> tuple[str, str]:
    """Create a hashed server-side session and return (raw_session_token, csrf_token)."""
    raw_token = generate_token(32)
    csrf_token = generate_token(24)
    now = _utc_now()
    expires_at = now + timedelta(hours=SESSION_TTL_HOURS)
    with _connect() as conn:
        conn.execute("DELETE FROM sessions WHERE expires_at < ?", (now.isoformat(),))
        conn.execute(
            """
            INSERT INTO sessions (token_hash, user_id, csrf_token, created_at, expires_at)
            VALUES (?, ?, ?, ?, ?)
            """,
            (hash_token(raw_token), user_id, csrf_token, now.isoformat(), expires_at.isoformat()),
        )
    return raw_token, csrf_token


def get_session_user(raw_token: str | None) -> tuple[dict[str, Any], str] | None:
    """Validate raw session token, prune expired sessions, and return (user, csrf_token)."""
    if not raw_token:
        return None
    token_digest = hash_token(raw_token)
    with _connect() as conn:
        sess = conn.execute(
            "SELECT * FROM sessions WHERE token_hash = ?", (token_digest,)
        ).fetchone()
        if not sess:
            return None
        if datetime.fromisoformat(sess["expires_at"]) < _utc_now():
            conn.execute("DELETE FROM sessions WHERE token_hash = ?", (token_digest,))
            return None
        user = conn.execute(
            "SELECT * FROM users WHERE id = ?", (sess["user_id"],)
        ).fetchone()
        if not user:
            return None
        return _row_to_public_user(user), sess["csrf_token"]


def delete_session(raw_token: str | None) -> None:
    """Revoke a session from the database on logout."""
    if not raw_token:
        return
    with _connect() as conn:
        conn.execute("DELETE FROM sessions WHERE token_hash = ?", (hash_token(raw_token),))


def save_user_transactions(
    user_id: str, rows: list[dict[str, Any]], source_id: str | None = None
) -> list[dict[str, Any]]:
    """Persist validated transaction records scoped strictly to user_id."""
    if not rows:
        return []
    now = _utc_now().isoformat()
    saved: list[dict[str, Any]] = []
    with _connect() as conn:
        _migrate_transactions_pk_if_needed(conn)
        _ensure_ledger_source_columns(conn)
        for row in rows:
            amt = float(row["amount"])
            if not math.isfinite(amt) or amt <= 0:
                raise ValueError("Persisted transaction amount must be finite and positive")
            tx_id = str(row.get("id") or f"tx-{uuid.uuid4().hex[:12]}")
            tx_source = row.get("source_id") or source_id
            record = {
                "id": tx_id,
                "source_id": str(tx_source) if tx_source else None,
                "date": str(row["date"]),
                "description": str(row["description"]),
                "category": str(row["category"]),
                "channel": str(row.get("channel") or "Direct"),
                "type": str(row["type"]),
                "currency": str(row.get("currency") or "USD").upper(),
                "amount": round(amt, 2),
            }
            conn.execute(
                """
                INSERT INTO transactions (
                    id, user_id, source_id, date, description, category, channel, type, currency, amount, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(user_id, id) DO UPDATE SET
                    source_id = COALESCE(excluded.source_id, transactions.source_id),
                    date = excluded.date,
                    description = excluded.description,
                    category = excluded.category,
                    channel = excluded.channel,
                    type = excluded.type,
                    currency = excluded.currency,
                    amount = excluded.amount
                """,
                (
                    record["id"],
                    user_id,
                    record["source_id"],
                    record["date"],
                    encrypt_field(record["description"]),
                    record["category"],
                    record["channel"],
                    record["type"],
                    record["currency"],
                    record["amount"],
                    now,
                ),
            )
            saved.append(record)
    return saved


def save_user_quarantine(
    user_id: str, records: list[dict[str, Any]], source_id: str | None = None
) -> None:
    """Persist quarantined input records scoped strictly to user_id."""
    if not records:
        return
    now = _utc_now().isoformat()
    with _connect() as conn:
        _ensure_ledger_source_columns(conn)
        for item in records:
            q_source = item.get("source_id") or source_id
            raw_json = json.dumps(item.get("raw_value", ""))
            conn.execute(
                """
                INSERT INTO quarantine_logs (user_id, source_id, line_number, source, reason, raw_value, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    user_id,
                    str(q_source) if q_source else None,
                    int(item["line_number"]),
                    item.get("source"),
                    str(item["reason"]),
                    raw_json,
                    now,
                ),
            )


def _sync_legacy_upload_files(conn: sqlite3.Connection, user_id: str) -> None:
    """Assign any pre-existing source-less ledger rows to a manageable Saved Ledger batch."""
    orphan_tx = conn.execute(
        "SELECT COUNT(*) AS cnt, MIN(created_at) AS first_at FROM transactions WHERE user_id = ? AND source_id IS NULL",
        (user_id,),
    ).fetchone()
    orphan_q = conn.execute(
        "SELECT COUNT(*) AS cnt, MIN(created_at) AS first_at FROM quarantine_logs WHERE user_id = ? AND source_id IS NULL",
        (user_id,),
    ).fetchone()
    tx_cnt = int(orphan_tx["cnt"]) if orphan_tx else 0
    q_cnt = int(orphan_q["cnt"]) if orphan_q else 0
    if tx_cnt == 0 and q_cnt == 0:
        return

    legacy_id = "legacy-saved"
    ts = (orphan_tx["first_at"] if orphan_tx and orphan_tx["first_at"] else None) or (
        orphan_q["first_at"] if orphan_q and orphan_q["first_at"] else _utc_now().isoformat()
    )
    conn.execute(
        "UPDATE transactions SET source_id = ? WHERE user_id = ? AND source_id IS NULL",
        (legacy_id, user_id),
    )
    conn.execute(
        "UPDATE quarantine_logs SET source_id = ? WHERE user_id = ? AND source_id IS NULL",
        (legacy_id, user_id),
    )
    conn.execute(
        """
        INSERT INTO upload_files (id, user_id, filename, valid_count, quarantine_count, is_active, uploaded_at)
        VALUES (?, ?, ?, ?, ?, 1, ?)
        ON CONFLICT(user_id, id) DO UPDATE SET
            valid_count = upload_files.valid_count + excluded.valid_count,
            quarantine_count = upload_files.quarantine_count + excluded.quarantine_count
        """,
        (legacy_id, user_id, "Saved Ledger", tx_cnt, q_cnt, ts),
    )


def save_user_upload_file(
    user_id: str,
    file_id: str,
    filename: str,
    valid_count: int,
    quarantine_count: int,
    uploaded_at: str | None = None,
) -> dict[str, Any]:
    """Create or update an uploaded file record scoped to user_id."""
    ts = uploaded_at or _utc_now().isoformat()
    with _connect() as conn:
        conn.execute(
            """
            INSERT INTO upload_files (id, user_id, filename, valid_count, quarantine_count, is_active, uploaded_at)
            VALUES (?, ?, ?, ?, ?, 1, ?)
            ON CONFLICT(user_id, id) DO UPDATE SET
                filename = excluded.filename,
                valid_count = excluded.valid_count,
                quarantine_count = excluded.quarantine_count,
                is_active = 1,
                uploaded_at = excluded.uploaded_at
            """,
            (file_id, user_id, filename, int(valid_count), int(quarantine_count), ts),
        )
        row = conn.execute(
            "SELECT * FROM upload_files WHERE user_id = ? AND id = ?",
            (user_id, file_id),
        ).fetchone()
        assert row is not None
        return {
            "id": row["id"],
            "filename": row["filename"],
            "valid_count": int(row["valid_count"]),
            "quarantine_count": int(row["quarantine_count"]),
            "is_active": bool(row["is_active"]),
            "uploaded_at": row["uploaded_at"],
        }


def get_user_upload_files(user_id: str) -> list[dict[str, Any]]:
    """Return uploaded file history items for user_id newest first."""
    with _connect() as conn:
        _ensure_ledger_source_columns(conn)
        _sync_legacy_upload_files(conn, user_id)
        rows = conn.execute(
            """
            SELECT id, filename, valid_count, quarantine_count, is_active, uploaded_at
            FROM upload_files
            WHERE user_id = ?
            ORDER BY uploaded_at DESC
            """,
            (user_id,),
        ).fetchall()
    return [
        {
            "id": r["id"],
            "filename": r["filename"],
            "valid_count": int(r["valid_count"]),
            "quarantine_count": int(r["quarantine_count"]),
            "is_active": bool(r["is_active"]),
            "uploaded_at": r["uploaded_at"],
        }
        for r in rows
    ]


def set_user_upload_file_active(
    user_id: str, file_id: str, is_active: bool
) -> dict[str, Any] | None:
    """Toggle whether an uploaded file participates in user_id's ledger view."""
    with _connect() as conn:
        cur = conn.execute(
            "UPDATE upload_files SET is_active = ? WHERE user_id = ? AND id = ?",
            (1 if is_active else 0, user_id, file_id),
        )
        if cur.rowcount == 0:
            return None
        row = conn.execute(
            "SELECT id, filename, valid_count, quarantine_count, is_active, uploaded_at FROM upload_files WHERE user_id = ? AND id = ?",
            (user_id, file_id),
        ).fetchone()
        if not row:
            return None
        return {
            "id": row["id"],
            "filename": row["filename"],
            "valid_count": int(row["valid_count"]),
            "quarantine_count": int(row["quarantine_count"]),
            "is_active": bool(row["is_active"]),
            "uploaded_at": row["uploaded_at"],
        }


def delete_user_upload_file(user_id: str, file_id: str) -> bool:
    """Permanently delete a file history record and all its transactions/quarantine rows."""
    with _connect() as conn:
        _ensure_ledger_source_columns(conn)
        cur = conn.execute(
            "DELETE FROM upload_files WHERE user_id = ? AND id = ?",
            (user_id, file_id),
        )
        if cur.rowcount == 0:
            return False
        conn.execute(
            "DELETE FROM transactions WHERE user_id = ? AND source_id = ?",
            (user_id, file_id),
        )
        conn.execute(
            "DELETE FROM quarantine_logs WHERE user_id = ? AND source_id = ?",
            (user_id, file_id),
        )
        return True


def get_user_ledger(user_id: str) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """Load all persisted transactions and quarantine rows owned by user_id."""
    with _connect() as conn:
        _ensure_ledger_source_columns(conn)
        _sync_legacy_upload_files(conn, user_id)
        tx_rows = conn.execute(
            """
            SELECT id, source_id, date, description, category, channel, type, currency, amount
            FROM transactions
            WHERE user_id = ?
            ORDER BY date ASC, created_at ASC
            """,
            (user_id,),
        ).fetchall()
        q_rows = conn.execute(
            """
            SELECT source_id, line_number, source, reason, raw_value
            FROM quarantine_logs
            WHERE user_id = ?
            ORDER BY id ASC
            """,
            (user_id,),
        ).fetchall()

    transactions: list[dict[str, Any]] = []
    for r in tx_rows:
        item = dict(r)
        item["description"] = decrypt_field(item.get("description")) or ""
        transactions.append(item)
    quarantine: list[dict[str, Any]] = []
    for q in q_rows:
        try:
            raw_val = json.loads(q["raw_value"])
        except Exception:
            raw_val = q["raw_value"]
        quarantine.append(
            {
                "line_number": q["line_number"],
                "source": q["source"],
                "source_id": q["source_id"],
                "reason": q["reason"],
                "raw_value": raw_val,
            }
        )
    return transactions, quarantine


def delete_user_transaction(user_id: str, tx_id: str) -> bool:
    """Delete a single transaction strictly owned by user_id (IDOR-safe)."""
    with _connect() as conn:
        row = conn.execute(
            "SELECT source_id FROM transactions WHERE id = ? AND user_id = ?",
            (tx_id, user_id),
        ).fetchone()
        if not row:
            return False
        cur = conn.execute(
            "DELETE FROM transactions WHERE id = ? AND user_id = ?",
            (tx_id, user_id),
        )
        source_id = row["source_id"]
        if source_id:
            remaining = conn.execute(
                "SELECT COUNT(*) AS cnt FROM transactions WHERE user_id = ? AND source_id = ?",
                (user_id, source_id),
            ).fetchone()
            rem_count = int(remaining["cnt"]) if remaining else 0
            if rem_count == 0 and source_id == "manual-entries":
                conn.execute(
                    "DELETE FROM upload_files WHERE user_id = ? AND id = ?",
                    (user_id, source_id),
                )
            else:
                conn.execute(
                    "UPDATE upload_files SET valid_count = ? WHERE user_id = ? AND id = ?",
                    (rem_count, user_id, source_id),
                )
        return cur.rowcount > 0


def clear_user_ledger(user_id: str) -> None:
    """Delete all transactions, quarantine logs, and file records owned by user_id."""
    with _connect() as conn:
        conn.execute("DELETE FROM transactions WHERE user_id = ?", (user_id,))
        conn.execute("DELETE FROM quarantine_logs WHERE user_id = ?", (user_id,))
        conn.execute("DELETE FROM upload_files WHERE user_id = ?", (user_id,))
