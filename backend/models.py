"""Pydantic schemas for LedgerFlow ingestion, filtering, and analytics."""

from __future__ import annotations

from datetime import date as DateType
from datetime import datetime
import re
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

TransactionType = Literal["sale", "expense"]


def _parse_iso_date(value: Any) -> str:
    """Validate and normalize a date input into ISO YYYY-MM-DD format."""
    if value is None:
        raise ValueError("Missing date")
    if isinstance(value, datetime):
        return value.date().isoformat()
    if isinstance(value, DateType):
        return value.isoformat()

    raw = str(value).strip()
    if not raw or raw.lower() in {"nan", "nat", "none", "null"}:
        raise ValueError("Missing date")

    for fmt in (
        "%Y-%m-%d",
        "%Y/%m/%d",
        "%m/%d/%Y",
        "%d/%m/%Y",
        "%d-%m-%Y",
        "%d.%m.%Y",
        "%Y.%m.%d",
        "%d-%b-%Y",
        "%d %b %Y",
        "%b %d, %Y",
        "%Y-%m-%d %H:%M:%S",
        "%Y-%m-%dT%H:%M:%S",
    ):
        try:
            return datetime.strptime(raw, fmt).date().isoformat()
        except ValueError:
            continue

    raise ValueError(f"Invalid date '{raw}' (expected YYYY-MM-DD)")


_AMOUNT_PREFIX_RE = re.compile(
    r"^\s*([+-]?)\s*(?:rs\.?|inr|usd|eur|gbp|aed|jpy|[₹$€£¥₩₽₺฿₫₱₦₴₪₡])+\s*",
    re.IGNORECASE,
)


def _parse_positive_amount(value: Any) -> float:
    """Validate and coerce an amount into a finite positive float."""
    if value is None or isinstance(value, bool):
        raise ValueError("Missing or invalid amount")

    if isinstance(value, (int, float)):
        numeric = float(value)
    else:
        raw_str = str(value).strip()
        if not raw_str or raw_str.lower() in {"nan", "inf", "-inf", "none", "null", "n/a"}:
            raise ValueError(f"Non-numeric amount '{value}'")
        # Allow optional +/- sign before or after leading currency symbols (e.g. -₹500 or ₹-500)
        cleaned = _AMOUNT_PREFIX_RE.sub(r"\1", raw_str).replace(",", "").strip()
        cleaned = re.sub(r"[₹$€£¥₩₽₺฿₫₱₦₴₪₡\s]+", "", cleaned)
        if not cleaned or cleaned.lower() in {"nan", "inf", "-inf", "none", "null", "n/a"}:
            raise ValueError(f"Non-numeric amount '{value}'")
        try:
            numeric = float(cleaned)
        except ValueError as exc:
            raise ValueError(f"Non-numeric amount '{value}'") from exc

    if numeric != numeric or numeric in (float("inf"), float("-inf")):
        raise ValueError(f"Non-finite amount '{value}'")
    if numeric <= 0:
        raise ValueError(f"Amount must be greater than 0 (got {numeric})")
    if numeric > 1e12:
        raise ValueError("Amount exceeds maximum supported limit")

    return round(numeric, 2)


def _parse_currency(value: Any) -> str:
    """Validate and normalize a 3-letter ISO currency code, defaulting blanks to USD."""
    if value is None:
        return "USD"
    code = str(value).strip().upper()
    if not code or code in {"NAN", "NONE", "NULL"}:
        return "USD"
    if len(code) != 3 or not code.isalpha() or not code.isascii():
        raise ValueError(f"Invalid currency code '{value}' (expected 3-letter code like USD)")
    return code


class TransactionIn(BaseModel):
    """Canonical validated transaction input schema."""

    model_config = ConfigDict(extra="ignore", str_strip_whitespace=True)

    id: str | None = Field(default=None, max_length=100)
    source_id: str | None = Field(default=None, max_length=100)
    date: str
    description: str
    category: str
    channel: str = "Direct"
    type: TransactionType
    currency: str = "USD"
    amount: float

    @field_validator("date", mode="before")
    @classmethod
    def validate_date(cls, value: Any) -> str:
        """Normalize supported date strings/objects to YYYY-MM-DD."""
        return _parse_iso_date(value)

    @field_validator("description", "category", mode="before")
    @classmethod
    def validate_non_empty_text(cls, value: Any, info: Any) -> str:
        """Ensure required text fields are present, clean, and within length bounds."""
        if value is None:
            raise ValueError(f"Missing {info.field_name}")
        raw = "".join(ch for ch in str(value) if ch >= " " and ch != "\x7f")
        text = " ".join(raw.split())
        if not text or text.lower() in {"nan", "none", "null"}:
            raise ValueError(f"Missing {info.field_name}")
        limit = 200 if info.field_name == "description" else 80
        if len(text) > limit:
            raise ValueError(f"{info.field_name.capitalize()} exceeds {limit} characters")
        return text

    @field_validator("channel", mode="before")
    @classmethod
    def validate_channel(cls, value: Any) -> str:
        """Default blank channels to Direct while preserving explicit values."""
        if value is None:
            return "Direct"
        text = str(value).strip()
        if not text or text.lower() in {"nan", "none", "null"}:
            return "Direct"
        return text

    @field_validator("type", mode="before")
    @classmethod
    def validate_type(cls, value: Any) -> str:
        """Validate transaction type, accepting clear sale/expense synonyms."""
        if value is None:
            raise ValueError("Missing transaction type")
        normalized = str(value).strip().lower()
        synonyms = {
            "sale": "sale",
            "sales": "sale",
            "income": "sale",
            "revenue": "sale",
            "credit": "sale",
            "cr": "sale",
            "expense": "expense",
            "expenses": "expense",
            "spend": "expense",
            "cost": "expense",
            "debit": "expense",
            "dr": "expense",
            "purchase": "expense",
        }
        if normalized not in synonyms:
            raise ValueError(
                f"Invalid transaction type '{value}' (expected 'sale' or 'expense')"
            )
        return synonyms[normalized]

    @field_validator("currency", mode="before")
    @classmethod
    def validate_currency(cls, value: Any) -> str:
        """Validate 3-letter currency code with USD fallback when omitted."""
        return _parse_currency(value)

    @field_validator("amount", mode="before")
    @classmethod
    def validate_amount(cls, value: Any) -> float:
        """Validate numeric positive transaction amount."""
        return _parse_positive_amount(value)


class TransactionOut(BaseModel):
    """Enriched transaction record returned by the analytics pipeline."""

    id: str
    source_id: str | None = None
    date: str
    description: str
    category: str
    channel: str
    type: TransactionType
    currency: str = "USD"
    amount: float
    converted_amount: float | None = None
    converted_currency: str | None = None
    signed_amount: float
    running_balance: float
    step_delta: float
    is_anomaly: bool
    anomaly_reason: str | None = None


class QuarantineRecord(BaseModel):
    """Isolated invalid input row with exact line context and failure reason."""

    line_number: int
    raw_value: dict[str, Any] | str
    reason: str
    source: str | None = None
    source_id: str | None = None


class UploadedFileOut(BaseModel):
    """Metadata and active flag for an uploaded file or entry batch."""

    id: str
    filename: str
    valid_count: int
    quarantine_count: int
    is_active: bool = True
    uploaded_at: str


class FileToggleRequest(BaseModel):
    """Toggle whether an uploaded file participates in ledger analysis."""

    is_active: bool


class FilterRequest(BaseModel):
    """Request payload for filtering, sequence analysis, and CSV export."""

    transactions: list[TransactionIn] = Field(default_factory=list, max_length=10_000)
    category: str | None = None
    channel: str | None = None
    transaction_type: TransactionType | None = None
    start_date: str | None = None
    end_date: str | None = None
    min_amount: float | None = Field(default=None, ge=0)
    search: str | None = None
    only_anomalies: bool = False
    anomaly_threshold: float = Field(default=5000.0, gt=0)
    spike_delta_threshold: float = Field(default=3000.0, gt=0)
    target_currency: str | None = None
    page: int = Field(default=1, ge=1)
    page_size: int = Field(default=25, ge=1, le=500)

    @field_validator("target_currency", mode="before")
    @classmethod
    def validate_target_currency(cls, value: Any) -> str | None:
        """Normalize optional display currency code or keep None when unset."""
        if value is None or str(value).strip() == "":
            return None
        return _parse_currency(value)

    @field_validator("start_date", "end_date", mode="before")
    @classmethod
    def validate_filter_dates(cls, value: Any) -> str | None:
        """Normalize optional date filter bounds or keep None when omitted."""
        if value is None or str(value).strip() == "":
            return None
        return _parse_iso_date(value)


class BreakdownItem(BaseModel):
    """Aggregated metric slice by category or channel."""

    label: str
    total: float
    count: int
    sales: float
    expenses: float


class MonthlyPoint(BaseModel):
    """Monthly time-series aggregation point for charts and trend analysis."""

    month: str
    total_amount: float
    sales: float
    expenses: float
    net_amount: float
    cumulative_amount: float
    cumulative_net_balance: float
    transaction_count: int


class LedgerSummary(BaseModel):
    """Summary KPIs and chart series computed from filtered transactions."""

    total_amount: float
    total_sales: float
    total_expenses: float
    net_balance: float
    profit_margin_pct: float = 0.0
    mom_profit_change_pct: float | None = None
    sales_count: int = 0
    expense_count: int = 0
    transaction_count: int
    average_transaction: float
    flagged_count: int
    anomaly_share_pct: float
    categories: list[str]
    channels: list[str]
    display_currency: str = "USD"
    rates_source: str = "none"
    category_totals: list[BreakdownItem]
    channel_totals: list[BreakdownItem]
    monthly_series: list[MonthlyPoint]


class AnalyzeResponse(BaseModel):
    """Response payload containing enriched transactions, paged slice, and KPIs."""

    transactions: list[TransactionOut]
    paged_transactions: list[TransactionOut]
    total_filtered: int
    page: int
    page_size: int
    total_pages: int
    summary: LedgerSummary


class IngestionResponse(BaseModel):
    """Response payload from sample loading or multi-format file upload."""

    filename: str
    source_id: str | None = None
    valid_count: int
    quarantine_count: int
    quarantine_log: list[QuarantineRecord]
    analysis: AnalyzeResponse
    files: list[UploadedFileOut] = Field(default_factory=list)


class SignupRequest(BaseModel):
    """Request payload for creating a new email-authenticated user account."""

    model_config = ConfigDict(str_strip_whitespace=True)

    name: str = Field(min_length=2, max_length=100)
    email: str = Field(min_length=5, max_length=254)
    password: str = Field(min_length=8, max_length=128)
    accepted_terms: bool

    @field_validator("name", mode="before")
    @classmethod
    def clean_name(cls, value: Any) -> str:
        """Strip control characters and normalize whitespace in display names."""
        if value is None:
            raise ValueError("Missing name")
        cleaned = "".join(ch for ch in str(value) if ch >= " " and ch != "\x7f")
        return " ".join(cleaned.split())


class VerifyEmailRequest(BaseModel):
    """Request payload for verifying a newly registered email with a 6-digit code."""

    model_config = ConfigDict(str_strip_whitespace=True)

    email: str = Field(min_length=5, max_length=254)
    code: str = Field(min_length=6, max_length=6)


class ResendCodeRequest(BaseModel):
    """Request payload for resending an email verification code."""

    model_config = ConfigDict(str_strip_whitespace=True)

    email: str = Field(min_length=5, max_length=254)


class LoginRequest(BaseModel):
    """Request payload for email/password authentication."""

    model_config = ConfigDict(str_strip_whitespace=True)

    email: str = Field(min_length=5, max_length=254)
    password: str = Field(min_length=1, max_length=128)


class AuthUserOut(BaseModel):
    """Public user profile returned to the frontend (never includes password hashes)."""

    id: str
    name: str
    username: str | None = None
    avatar_url: str | None = None
    email: str
    auth_provider: str
    email_verified: bool
    accepted_terms: bool
    created_at: str


class ProfileUpdateRequest(BaseModel):
    """Request payload for updating display name, handle, and profile photo."""

    model_config = ConfigDict(str_strip_whitespace=True)

    name: str = Field(min_length=2, max_length=100)
    username: str | None = Field(default=None, max_length=32)
    avatar_url: str | None = Field(default=None, max_length=400_000)

    @field_validator("name", mode="before")
    @classmethod
    def clean_profile_name(cls, value: Any) -> str:
        """Strip control characters and normalize whitespace in display names."""
        if value is None:
            raise ValueError("Missing name")
        cleaned = "".join(ch for ch in str(value) if ch >= " " and ch != "\x7f")
        return " ".join(cleaned.split())


class SignupResponse(BaseModel):
    """Response returned after account creation with verification delivery notice."""

    status: Literal["verification_required"]
    email: str
    delivery_mode: Literal["smtp", "smtp_unconfigured"]
    message: str


class AuthSessionResponse(BaseModel):
    """Authenticated session response including public user profile and CSRF token."""

    authenticated: bool
    user: AuthUserOut | None = None
    csrf_token: str | None = None

