"""Pure-Python sequence, itertools, and higher-order analytics pipeline."""

from __future__ import annotations

import itertools
import math
import uuid
from collections import defaultdict
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
from operator import itemgetter
from typing import Any, Callable, Iterable

from backend.currencies import convert_amount
from backend.models import (
    AnalyzeResponse,
    BreakdownItem,
    FilterRequest,
    LedgerSummary,
    MonthlyPoint,
    TransactionOut,
)

Predicate = Callable[[dict[str, Any]], bool]
_TWO_DP = Decimal("0.01")
_ONE_DP = Decimal("0.1")


def _dec(value: Any) -> Decimal:
    """Convert numeric input into a finite Decimal without binary float drift."""
    if isinstance(value, Decimal):
        return value if value.is_finite() else Decimal("0")
    try:
        dec = Decimal(str(value if value is not None else 0))
    except (InvalidOperation, ValueError, TypeError):
        return Decimal("0")
    return dec if dec.is_finite() else Decimal("0")


def _money(value: Decimal) -> float:
    """Quantize a Decimal amount to exact 2-decimal-place currency float."""
    return float(value.quantize(_TWO_DP, rounding=ROUND_HALF_UP))


def _record_dec(record: dict[str, Any]) -> Decimal:
    """Extract effective transaction Decimal amount (converted when available)."""
    return _dec(record.get("converted_amount", record.get("amount", 0)))


def by_category(category: str | None) -> Predicate:
    """Return a predicate closure matching a transaction category."""
    normalized = (category or "").strip().lower()
    if not normalized or normalized == "all":
        return lambda _record: True
    return lambda record: str(record.get("category", "")).strip().lower() == normalized


def by_channel(channel: str | None) -> Predicate:
    """Return a predicate closure matching a transaction channel."""
    normalized = (channel or "").strip().lower()
    if not normalized or normalized == "all":
        return lambda _record: True
    return lambda record: str(record.get("channel", "")).strip().lower() == normalized


def by_type(transaction_type: str | None) -> Predicate:
    """Return a predicate closure matching 'sale' or 'expense'."""
    normalized = (transaction_type or "").strip().lower()
    if not normalized or normalized == "all":
        return lambda _record: True
    return lambda record: str(record.get("type", "")).strip().lower() == normalized


def by_date_range(start_date: str | None, end_date: str | None) -> Predicate:
    """Return a predicate closure constraining ISO date bounds inclusively."""
    start = (start_date or "").strip()
    end = (end_date or "").strip()

    def _matches(record: dict[str, Any]) -> bool:
        tx_date = str(record.get("date", ""))
        if start and tx_date < start:
            return False
        if end and tx_date > end:
            return False
        return True

    return _matches


def by_min_amount(min_amount: float | None) -> Predicate:
    """Return a predicate closure matching amounts >= min_amount."""
    if min_amount is None:
        return lambda _record: True
    threshold = _dec(min_amount)
    return lambda record: _record_dec(record) >= threshold


def by_search(query: str | None) -> Predicate:
    """Return a predicate closure performing case-insensitive substring search."""
    term = (query or "").strip().lower()
    if not term:
        return lambda _record: True

    def _matches(record: dict[str, Any]) -> bool:
        haystack = " ".join(
            str(record.get(field, "")).lower()
            for field in ("description", "category", "channel", "date", "type", "id")
        )
        return term in haystack

    return _matches


def by_anomaly_only(only_anomalies: bool) -> Predicate:
    """Return a predicate closure keeping only flagged anomaly rows when enabled."""
    if not only_anomalies:
        return lambda _record: True
    return lambda record: bool(record.get("is_anomaly", False))


def compose_filters(*predicates: Predicate) -> Predicate:
    """Compose multiple predicate functions into a single logical-AND predicate."""
    active_predicates: tuple[Predicate, ...] = tuple(predicates)
    return lambda record: all(predicate(record) for predicate in active_predicates)


def normalize_records(
    raw_records: Iterable[dict[str, Any]],
    target_currency: str | None = None,
    rates_per_usd: dict[str, float] | None = None,
) -> list[dict[str, Any]]:
    """Return fresh, chronologically sorted copies without mutating input dicts."""
    prepared: list[dict[str, Any]] = []
    for index, item in enumerate(raw_records, start=1):
        amount_dec = _dec(item["amount"]).quantize(_TWO_DP, rounding=ROUND_HALF_UP)
        currency = str(item.get("currency") or "USD").strip().upper()
        converted_dec = (
            _dec(convert_amount(amount_dec, currency, target_currency, rates_per_usd))
            if target_currency
            else amount_dec
        )
        effective_currency = target_currency or currency
        tx_type = str(item["type"]).strip().lower()
        signed_dec = converted_dec if tx_type == "sale" else -converted_dec
        record_id = item.get("id") or f"tx-{index:04d}-{uuid.uuid4().hex[:6]}"
        prepared.append(
            {
                "id": str(record_id),
                "source_id": item.get("source_id"),
                "date": str(item["date"]),
                "description": str(item["description"]),
                "category": str(item["category"]),
                "channel": str(item.get("channel") or "Direct"),
                "type": tx_type,
                "currency": currency,
                "amount": float(amount_dec),
                "converted_amount": _money(converted_dec),
                "converted_currency": effective_currency,
                "signed_amount": _money(signed_dec),
            }
        )

    return sorted(prepared, key=itemgetter("date", "id"))


def compute_running_balances(records: list[dict[str, Any]]) -> list[float]:
    """Compute exact Decimal running net ledger balances via itertools.accumulate."""
    if not records:
        return []
    signed_amounts = (_dec(rec.get("signed_amount", 0)) for rec in records)
    return [_money(val) for val in itertools.accumulate(signed_amounts)]


def compute_step_deltas(records: list[dict[str, Any]]) -> list[float]:
    """Compute consecutive transaction amount deltas using itertools.pairwise."""
    if not records:
        return []
    deltas: list[float] = [0.0]
    for previous, current in itertools.pairwise(records):
        deltas.append(_money(_record_dec(current) - _record_dec(previous)))
    return deltas


def enrich_sequence(
    records: list[dict[str, Any]],
    anomaly_threshold: float = 5000.0,
    spike_delta_threshold: float = 3000.0,
    display_currency: str | None = None,
) -> list[dict[str, Any]]:
    """Attach running balances, step deltas, and anomaly flags via pure transforms."""
    if not records:
        return []

    balances = compute_running_balances(records)
    deltas = compute_step_deltas(records)
    unit_prefix = f"{display_currency} " if display_currency else "$"

    enriched: list[dict[str, Any]] = []
    for record, balance, delta in zip(records, balances, deltas):
        effective_amt = float(record.get("converted_amount", record["amount"]))
        reasons: list[str] = []
        if effective_amt >= anomaly_threshold:
            reasons.append(f"High value (>= {unit_prefix}{anomaly_threshold:,.2f})")
        if abs(delta) >= spike_delta_threshold:
            sign = "+" if delta >= 0 else "-"
            reasons.append(f"Step spike ({sign}{unit_prefix}{abs(delta):,.2f})")

        enriched.append(
            {
                **record,
                "running_balance": balance,
                "step_delta": delta,
                "is_anomaly": bool(reasons),
                "anomaly_reason": "; ".join(reasons) if reasons else None,
            }
        )

    return enriched


def paginate_records(
    records: list[dict[str, Any]], page: int = 1, page_size: int = 25
) -> list[dict[str, Any]]:
    """Slice a page window from ordered records using itertools.islice."""
    start = max(page - 1, 0) * page_size
    stop = start + page_size
    return list(itertools.islice(records, start, stop))


def _build_group_breakdown(
    records: list[dict[str, Any]], group_field: str
) -> list[BreakdownItem]:
    """Aggregate exact Decimal totals, counts, sales, and expenses by dimension."""
    grouped: dict[str, dict[str, Decimal | int]] = defaultdict(
        lambda: {
            "total": Decimal("0"),
            "count": 0,
            "sales": Decimal("0"),
            "expenses": Decimal("0"),
        }
    )
    for rec in records:
        bucket = grouped[str(rec[group_field])]
        amt = _record_dec(rec)
        bucket["total"] = bucket["total"] + amt  # type: ignore[operator]
        bucket["count"] = int(bucket["count"]) + 1
        if rec["type"] == "sale":
            bucket["sales"] = bucket["sales"] + amt  # type: ignore[operator]
        else:
            bucket["expenses"] = bucket["expenses"] + amt  # type: ignore[operator]

    items = [
        BreakdownItem(
            label=label,
            total=_money(vals["total"]),  # type: ignore[arg-type]
            count=int(vals["count"]),
            sales=_money(vals["sales"]),  # type: ignore[arg-type]
            expenses=_money(vals["expenses"]),  # type: ignore[arg-type]
        )
        for label, vals in grouped.items()
    ]
    return sorted(items, key=lambda item: item.total, reverse=True)


def _build_monthly_series(records: list[dict[str, Any]]) -> list[MonthlyPoint]:
    """Aggregate monthly totals and exact cumulative trends via itertools.accumulate."""
    if not records:
        return []

    monthly_buckets: dict[str, dict[str, Decimal | int]] = defaultdict(
        lambda: {
            "total_amount": Decimal("0"),
            "sales": Decimal("0"),
            "expenses": Decimal("0"),
            "net_amount": Decimal("0"),
            "count": 0,
        }
    )
    for rec in records:
        month_key = str(rec["date"])[:7]
        bucket = monthly_buckets[month_key]
        amt = _record_dec(rec)
        signed = _dec(rec["signed_amount"])
        bucket["total_amount"] = bucket["total_amount"] + amt  # type: ignore[operator]
        bucket["net_amount"] = bucket["net_amount"] + signed  # type: ignore[operator]
        bucket["count"] = int(bucket["count"]) + 1
        if rec["type"] == "sale":
            bucket["sales"] = bucket["sales"] + amt  # type: ignore[operator]
        else:
            bucket["expenses"] = bucket["expenses"] + amt  # type: ignore[operator]

    ordered_months = sorted(monthly_buckets.keys())
    cum_gross = list(
        itertools.accumulate(
            monthly_buckets[m]["total_amount"] for m in ordered_months  # type: ignore[misc]
        )
    )
    cum_net = list(
        itertools.accumulate(
            monthly_buckets[m]["net_amount"] for m in ordered_months  # type: ignore[misc]
        )
    )

    return [
        MonthlyPoint(
            month=month,
            total_amount=_money(monthly_buckets[month]["total_amount"]),  # type: ignore[arg-type]
            sales=_money(monthly_buckets[month]["sales"]),  # type: ignore[arg-type]
            expenses=_money(monthly_buckets[month]["expenses"]),  # type: ignore[arg-type]
            net_amount=_money(monthly_buckets[month]["net_amount"]),  # type: ignore[arg-type]
            cumulative_amount=_money(gross_val),  # type: ignore[arg-type]
            cumulative_net_balance=_money(net_val),  # type: ignore[arg-type]
            transaction_count=int(monthly_buckets[month]["count"]),
        )
        for month, gross_val, net_val in zip(ordered_months, cum_gross, cum_net)
    ]


def build_summary(
    enriched_records: list[dict[str, Any]],
    all_categories: set[str],
    all_channels: set[str],
    display_currency: str = "USD",
    rates_source: str = "none",
) -> LedgerSummary:
    """Compute exact Decimal KPIs and monthly trends from filtered transactions."""
    tx_count = len(enriched_records)
    total_dec = sum((_record_dec(r) for r in enriched_records), Decimal("0"))
    sales_rows = [r for r in enriched_records if r["type"] == "sale"]
    expense_rows = [r for r in enriched_records if r["type"] == "expense"]
    sales_dec = sum((_record_dec(r) for r in sales_rows), Decimal("0"))
    expenses_dec = sum((_record_dec(r) for r in expense_rows), Decimal("0"))
    net_dec = sales_dec - expenses_dec

    profit_margin_pct = (
        float(((net_dec / sales_dec) * Decimal("100")).quantize(_ONE_DP, rounding=ROUND_HALF_UP))
        if sales_dec > 0
        else 0.0
    )
    average_tx = _money(total_dec / Decimal(tx_count)) if tx_count else 0.0
    flagged_count = sum(1 for _ in filter(by_anomaly_only(True), enriched_records))
    anomaly_share_pct = (
        float(((Decimal(flagged_count) / Decimal(tx_count)) * Decimal("100")).quantize(_TWO_DP, rounding=ROUND_HALF_UP))
        if tx_count
        else 0.0
    )
    monthly_series = _build_monthly_series(enriched_records)

    mom_profit_change_pct: float | None = None
    if len(monthly_series) >= 2:
        prev_net = _dec(monthly_series[-2].net_amount)
        curr_net = _dec(monthly_series[-1].net_amount)
        if prev_net != 0:
            mom_dec = ((curr_net - prev_net) / abs(prev_net)) * Decimal("100")
            mom_profit_change_pct = float(mom_dec.quantize(_ONE_DP, rounding=ROUND_HALF_UP))

    return LedgerSummary(
        total_amount=_money(total_dec),
        total_sales=_money(sales_dec),
        total_expenses=_money(expenses_dec),
        net_balance=_money(net_dec),
        profit_margin_pct=profit_margin_pct,
        mom_profit_change_pct=mom_profit_change_pct,
        sales_count=len(sales_rows),
        expense_count=len(expense_rows),
        transaction_count=tx_count,
        average_transaction=average_tx,
        flagged_count=flagged_count,
        anomaly_share_pct=anomaly_share_pct,
        categories=sorted(all_categories),
        channels=sorted(all_channels),
        display_currency=display_currency,
        rates_source=rates_source,
        category_totals=_build_group_breakdown(enriched_records, "category"),
        channel_totals=_build_group_breakdown(enriched_records, "channel"),
        monthly_series=monthly_series,
    )


def analyze_transactions(
    request: FilterRequest,
    rates_per_usd: dict[str, float] | None = None,
    rates_source: str = "none",
) -> AnalyzeResponse:
    """Run the full pure-Python filter, sequence, anomaly, and summary pipeline."""
    raw_dicts = [tx.model_dump() for tx in request.transactions]
    sorted_records = normalize_records(
        raw_dicts,
        target_currency=request.target_currency,
        rates_per_usd=rates_per_usd,
    )

    all_categories = {rec["category"] for rec in sorted_records}
    all_channels = {rec["channel"] for rec in sorted_records}

    dimension_filter = compose_filters(
        by_category(request.category),
        by_channel(request.channel),
        by_type(request.transaction_type),
        by_date_range(request.start_date, request.end_date),
        by_min_amount(request.min_amount),
        by_search(request.search),
    )
    filtered_records = list(filter(dimension_filter, sorted_records))

    enriched_records = enrich_sequence(
        filtered_records,
        anomaly_threshold=request.anomaly_threshold,
        spike_delta_threshold=request.spike_delta_threshold,
        display_currency=request.target_currency,
    )

    if request.only_anomalies:
        enriched_records = list(filter(by_anomaly_only(True), enriched_records))

    total_filtered = len(enriched_records)
    total_pages = max(1, math.ceil(total_filtered / request.page_size))
    current_page = min(request.page, total_pages)
    paged_slice = paginate_records(
        enriched_records, page=current_page, page_size=request.page_size
    )

    summary = build_summary(
        enriched_records,
        all_categories,
        all_channels,
        display_currency=request.target_currency or "USD",
        rates_source=rates_source,
    )

    return AnalyzeResponse(
        transactions=[TransactionOut(**rec) for rec in enriched_records],
        paged_transactions=[TransactionOut(**rec) for rec in paged_slice],
        total_filtered=total_filtered,
        page=current_page,
        page_size=request.page_size,
        total_pages=total_pages,
        summary=summary,
    )
