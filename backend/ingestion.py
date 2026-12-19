"""Multi-format transaction ingestion (.csv, .xlsx, .json) with quarantine logging."""

from __future__ import annotations

import csv
import io
import json
import re
from datetime import date, datetime
from pathlib import Path, PurePosixPath
from typing import Any

import pandas as pd
from pydantic import ValidationError

from backend.models import QuarantineRecord, TransactionIn

SUPPORTED_EXTENSIONS = {".csv", ".xlsx", ".json"}

FIELD_ALIASES = {
    "tx_id": "id",
    "reference": "id",
    "tx_date": "date",
    "transaction_date": "date",
    "entry_date": "date",
    "order_date": "date",
    "posted_date": "date",
    "desc": "description",
    "memo": "description",
    "note": "description",
    "notes": "description",
    "item": "description",
    "title": "description",
    "particulars": "description",
    "narration": "description",
    "merchant": "description",
    "payee": "description",
    "name": "description",
    "details": "description",
    "cat": "category",
    "expense_category": "category",
    "group": "category",
    "tag": "category",
    "head": "category",
    "transaction_type": "type",
    "tx_type": "type",
    "kind": "type",
    "entry_type": "type",
    "flow": "type",
    "amt": "amount",
    "value": "amount",
    "total": "amount",
    "price": "amount",
    "cost": "amount",
    "source_channel": "channel",
    "payment_method": "channel",
    "payment_mode": "channel",
    "mode": "channel",
    "method": "channel",
    "account": "channel",
    "curr": "currency",
    "currency_code": "currency",
}
CANONICAL_HEADER_FIELDS = {
    "id",
    "date",
    "description",
    "category",
    "channel",
    "type",
    "currency",
    "amount",
}
_HEADER_UNIT_RE = re.compile(r"\s*\([^)]*\)\s*$")


def _sanitize_value(value: Any) -> Any:
    """Convert pandas/datetime/NaN values into JSON-safe Python primitives."""
    if value is None:
        return None
    if isinstance(value, (datetime, date)):
        return value.isoformat()
    try:
        if pd.isna(value):
            return None
    except (TypeError, ValueError):
        pass
    if isinstance(value, float) and (value != value or value in (float("inf"), float("-inf"))):
        return str(value)
    return value


def _sanitize_raw_row(raw_row: dict[Any, Any]) -> dict[str, Any]:
    """Normalize dict keys and ensure every value is JSON-serializable."""
    sanitized: dict[str, Any] = {}
    for key, value in raw_row.items():
        safe_key = "_extra" if key is None else str(key)
        sanitized[safe_key] = _sanitize_value(value)
    return sanitized


def _canonical_header_name(raw_key: Any) -> str:
    """Normalize a column header name (stripping units like '(₹)' and mapping aliases)."""
    clean_key = str(raw_key or "").strip().lower()
    if not clean_key or clean_key.startswith("unnamed:"):
        return ""
    clean_key = _HEADER_UNIT_RE.sub("", clean_key).strip()
    clean_key = clean_key.replace(" ", "_")
    if clean_key in CANONICAL_HEADER_FIELDS:
        return clean_key
    return FIELD_ALIASES.get(clean_key, clean_key)


def _row_looks_like_header(cells: list[Any]) -> bool:
    """Return True when row cells match a recognizable transaction table header."""
    mapped = {_canonical_header_name(cell) for cell in cells} & CANONICAL_HEADER_FIELDS
    return "date" in mapped and len(mapped) >= 3


def _normalize_row_fields(raw_row: dict[Any, Any], source_name: str = "") -> dict[str, Any]:
    """Map trimmed/lowercase header names and common aliases to canonical fields."""
    normalized: dict[str, Any] = {}
    saw_inr_hint = "inr" in source_name.lower() or "₹" in source_name
    for key, value in raw_row.items():
        if key is None:
            continue
        raw_str = str(key).strip()
        if "₹" in raw_str or "(inr)" in raw_str.lower():
            saw_inr_hint = True
        canonical_key = _canonical_header_name(raw_str)
        if not canonical_key:
            continue
        clean_val = _sanitize_value(value)
        if canonical_key == "amount" and isinstance(clean_val, str) and "₹" in clean_val:
            saw_inr_hint = True
        if canonical_key not in normalized or normalized[canonical_key] is None:
            normalized[canonical_key] = clean_val

    if "currency" not in normalized and saw_inr_hint:
        normalized["currency"] = "INR"
    if "type" not in normalized:
        lower_src = source_name.lower()
        if "expense" in lower_src:
            normalized["type"] = "expense"
        elif "sale" in lower_src or "revenue" in lower_src:
            normalized["type"] = "sale"
    return normalized


def _format_validation_error(exc: ValidationError) -> str:
    """Produce concise, human-readable rejection reasons from Pydantic errors."""
    messages: list[str] = []
    for err in exc.errors():
        loc = ".".join(str(part) for part in err.get("loc", ()))
        msg = str(err.get("msg", "Invalid value")).removeprefix("Value error, ")
        if err.get("type") == "missing":
            messages.append(f"Missing required field '{loc}'")
        elif loc:
            messages.append(f"{loc}: {msg}")
        else:
            messages.append(msg)
    return "; ".join(messages)


def _validate_rows(
    indexed_rows: list[tuple[int, Any]], source_name: str
) -> tuple[list[dict[str, Any]], list[QuarantineRecord]]:
    """Validate candidate records and isolate failures into the quarantine log."""
    valid_records: list[dict[str, Any]] = []
    quarantine_log: list[QuarantineRecord] = []

    for line_number, raw_item in indexed_rows:
        if not isinstance(raw_item, dict):
            quarantine_log.append(
                QuarantineRecord(
                    line_number=line_number,
                    raw_value=str(raw_item),
                    reason="Expected a key/value object row",
                    source=source_name,
                )
            )
            continue

        if None in raw_item and raw_item[None]:
            quarantine_log.append(
                QuarantineRecord(
                    line_number=line_number,
                    raw_value=_sanitize_raw_row(raw_item),
                    reason="Row has more columns than header",
                    source=source_name,
                )
            )
            continue

        candidate = _normalize_row_fields(raw_item, source_name=source_name)
        try:
            validated = TransactionIn(**candidate)
            valid_records.append(validated.model_dump())
        except ValidationError as exc:
            quarantine_log.append(
                QuarantineRecord(
                    line_number=line_number,
                    raw_value=_sanitize_raw_row(raw_item),
                    reason=_format_validation_error(exc),
                    source=source_name,
                )
            )

    return valid_records, quarantine_log


def _parse_csv_bytes(content: bytes) -> list[tuple[int, dict[Any, Any]]]:
    """Read CSV bytes into (line_number, row_dict) tuples, skipping title banner rows."""
    try:
        text = content.decode("utf-8-sig")
    except UnicodeDecodeError as exc:
        raise ValueError("CSV file must be UTF-8 encoded") from exc

    if not text.strip():
        return []

    raw_rows = list(csv.reader(io.StringIO(text)))
    if not raw_rows:
        return []

    header_idx = 0
    for idx, row in enumerate(raw_rows[:20]):
        if _row_looks_like_header(row):
            header_idx = idx
            break

    header = [str(cell).strip() for cell in raw_rows[header_idx]]
    if not any(header):
        return []

    parsed: list[tuple[int, dict[Any, Any]]] = []
    for offset, row in enumerate(raw_rows[header_idx + 1 :], start=header_idx + 2):
        if not any(str(cell).strip() for cell in row):
            continue
        if len(parsed) >= MAX_TABULAR_ROWS:
            raise ValueError(f"CSV file exceeds the {MAX_TABULAR_ROWS}-row limit")
        row_dict: dict[Any, Any] = {}
        for col_idx, col_name in enumerate(header):
            row_dict[col_name] = row[col_idx] if col_idx < len(row) else None
        if len(row) > len(header):
            row_dict[None] = row[len(header) :]
        parsed.append((offset, row_dict))
    return parsed


MAX_XLSX_UNCOMPRESSED_BYTES = 25 * 1024 * 1024
MAX_XLSX_ARCHIVE_ENTRIES = 200
MAX_TABULAR_ROWS = 10_000


def _verify_xlsx_zip_safety(content: bytes) -> None:
    """Reject malformed archives or excessive uncompressed XML payloads."""
    import zipfile

    try:
        with zipfile.ZipFile(io.BytesIO(content)) as archive:
            infos = archive.infolist()
            if len(infos) > MAX_XLSX_ARCHIVE_ENTRIES:
                raise ValueError("Workbook archive contains too many entries")
            total_uncompressed = 0
            for info in infos:
                if info.flag_bits & 0x1:
                    raise ValueError("Password-protected Excel workbooks are not supported")
                normalized_entry = info.filename.replace("\\", "/")
                if info.filename.startswith(("/", "\\")) or ".." in PurePosixPath(normalized_entry).parts:
                    raise ValueError("Invalid workbook archive entry path")
                if info.file_size < 0:
                    raise ValueError("Invalid workbook archive entry")
                if (
                    info.compress_size > 0
                    and info.file_size > 1_000_000
                    and (info.file_size / info.compress_size) > 200
                ):
                    raise ValueError("Workbook compression ratio exceeds safety limit")
                total_uncompressed += info.file_size
                if total_uncompressed > MAX_XLSX_UNCOMPRESSED_BYTES:
                    raise ValueError("Workbook uncompressed content exceeds limit")
    except zipfile.BadZipFile as exc:
        raise ValueError("Uploaded file is not a valid .xlsx workbook") from exc


def _extract_sheet_rows(rows: list[list[Any]], header_idx: int) -> list[tuple[int, dict[Any, Any]]]:
    """Convert raw sheet rows from header_idx onward into (1-based line_number, dict) pairs."""
    if header_idx >= len(rows):
        return []
    raw_header = rows[header_idx]
    headers = [
        f"Unnamed: {idx}" if (cell is None or not str(cell).strip()) else str(cell).strip()
        for idx, cell in enumerate(raw_header)
    ]
    extracted: list[tuple[int, dict[Any, Any]]] = []
    for row_idx in range(header_idx + 1, len(rows)):
        row = rows[row_idx]
        if all(_sanitize_value(cell) is None or str(cell).strip() == "" for cell in row):
            continue
        row_dict: dict[Any, Any] = {
            headers[col_idx]: row[col_idx] if col_idx < len(row) else None
            for col_idx in range(len(headers))
        }
        extracted.append((row_idx + 1, row_dict))
    return extracted


def _parse_xlsx_bytes(content: bytes) -> list[tuple[int, dict[Any, Any]]]:
    """Read Excel .xlsx sheets, detecting header rows automatically across sheets."""
    if not content:
        return []
    _verify_xlsx_zip_safety(content)
    try:
        sheets = pd.read_excel(
            io.BytesIO(content),
            engine="openpyxl",
            sheet_name=None,
            header=None,
            dtype=object,
            nrows=MAX_TABULAR_ROWS + 25,
        )
    except Exception as exc:
        raise ValueError("Could not parse Excel workbook") from exc

    matched_rows: list[tuple[int, dict[Any, Any]]] = []
    fallback_rows: list[list[Any]] | None = None

    for df in sheets.values():
        if df.empty and len(df.columns) == 0:
            continue
        if len(df) > MAX_TABULAR_ROWS + 20:
            raise ValueError(f"Workbook exceeds the {MAX_TABULAR_ROWS}-row limit")
        raw_rows = df.values.tolist()
        if fallback_rows is None and raw_rows:
            fallback_rows = raw_rows
        for idx, row in enumerate(raw_rows[:25]):
            if _row_looks_like_header(row):
                matched_rows.extend(_extract_sheet_rows(raw_rows, idx))
                break

    if matched_rows:
        return matched_rows
    if fallback_rows:
        return _extract_sheet_rows(fallback_rows, 0)
    return []


def _parse_json_bytes(content: bytes) -> list[tuple[int, Any]]:
    """Read JSON bytes into (item_index, record) tuples."""
    try:
        text = content.decode("utf-8-sig")
    except UnicodeDecodeError as exc:
        raise ValueError("JSON file must be UTF-8 encoded") from exc

    if not text.strip():
        return []

    try:
        payload = json.loads(text)
    except json.JSONDecodeError as exc:
        raise ValueError(f"Invalid JSON syntax at line {exc.lineno}: {exc.msg}") from exc

    if isinstance(payload, dict) and isinstance(payload.get("transactions"), list):
        items = payload["transactions"]
    elif isinstance(payload, list):
        items = payload
    else:
        raise ValueError(
            "JSON root must be an array of objects or {'transactions': [...]}"
        )

    if len(items) > MAX_TABULAR_ROWS:
        raise ValueError(f"JSON file exceeds the {MAX_TABULAR_ROWS}-row limit")

    return [(idx, item) for idx, item in enumerate(items, start=1)]


def ingest_file_bytes(
    content: bytes, filename: str
) -> tuple[list[dict[str, Any]], list[QuarantineRecord]]:
    """Ingest uploaded .csv, .xlsx, or .json bytes into valid rows and quarantine log."""
    suffix = Path(filename).suffix.lower()
    if suffix not in SUPPORTED_EXTENSIONS:
        allowed = ", ".join(sorted(SUPPORTED_EXTENSIONS))
        raise ValueError(f"Unsupported file type '{suffix or 'unknown'}' (allowed: {allowed})")

    if suffix == ".csv":
        indexed_rows = _parse_csv_bytes(content)
    elif suffix == ".xlsx":
        indexed_rows = _parse_xlsx_bytes(content)
    else:
        indexed_rows = _parse_json_bytes(content)

    return _validate_rows(indexed_rows, source_name=Path(filename).name)


def ingest_file_path(file_path: Path) -> tuple[list[dict[str, Any]], list[QuarantineRecord]]:
    """Read a local .csv, .xlsx, or .json file from disk and validate its records."""
    return ingest_file_bytes(file_path.read_bytes(), file_path.name)
