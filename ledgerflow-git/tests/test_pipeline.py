"""Automated unit and API tests for LedgerFlow sequence pipeline, quarantine log, and endpoints."""

from __future__ import annotations

import csv
import io
from pathlib import Path

import openpyxl
import pytest
from fastapi.testclient import TestClient

from backend.ingestion import ingest_file_bytes, ingest_file_path
from backend.main import app
from backend.models import FilterRequest, TransactionIn
from backend.pipeline import (
    analyze_transactions,
    by_category,
    by_date_range,
    by_min_amount,
    by_search,
    compose_filters,
    compute_running_balances,
    compute_step_deltas,
    enrich_sequence,
    normalize_records,
    paginate_records,
)

PROJECT_ROOT = Path(__file__).resolve().parent.parent
SAMPLE_CSV = PROJECT_ROOT / "sample_data" / "sales_sample.csv"
SAMPLE_JSON = PROJECT_ROOT / "sample_data" / "expenses_sample.json"

client = TestClient(app)


def test_compose_filters_predicates() -> None:
    """Verify predicate closures compose cleanly without mutating inputs."""
    records = [
        {
            "id": "1",
            "date": "2026-01-10",
            "description": "Enterprise Cloud Hosting",
            "category": "Cloud Infrastructure",
            "channel": "Corporate Card",
            "type": "expense",
            "amount": 640.0,
        },
        {
            "id": "2",
            "date": "2026-02-15",
            "description": "Enterprise SaaS Annual Deal",
            "category": "SaaS Revenue",
            "channel": "Direct",
            "type": "sale",
            "amount": 8500.0,
        },
        {
            "id": "3",
            "date": "2026-03-01",
            "description": "Starter Subscription",
            "category": "SaaS Revenue",
            "channel": "Online",
            "type": "sale",
            "amount": 450.0,
        },
    ]

    predicate = compose_filters(
        by_category("SaaS Revenue"),
        by_date_range("2026-02-01", "2026-02-28"),
        by_min_amount(1000.0),
        by_search("enterprise"),
    )
    matched = list(filter(predicate, records))
    assert len(matched) == 1
    assert matched[0]["id"] == "2"


def test_sequence_operations_and_immutability() -> None:
    """Verify accumulate, pairwise deltas, anomaly detection, and non-mutation."""
    raw = [
        {
            "id": "tx-2",
            "date": "2026-02-01",
            "description": "Enterprise Spike",
            "category": "SaaS Revenue",
            "channel": "Direct",
            "type": "sale",
            "amount": 6200.0,
        },
        {
            "id": "tx-1",
            "date": "2026-01-01",
            "description": "Baseline Retainer",
            "category": "Consulting",
            "channel": "Direct",
            "type": "sale",
            "amount": 1000.0,
        },
        {
            "id": "tx-3",
            "date": "2026-02-10",
            "description": "Server Expense",
            "category": "Cloud Infrastructure",
            "channel": "Corporate Card",
            "type": "expense",
            "amount": 400.0,
        },
    ]
    raw_snapshot = [dict(row) for row in raw]

    ordered = normalize_records(raw)
    assert raw == raw_snapshot
    assert [row["id"] for row in ordered] == ["tx-1", "tx-2", "tx-3"]

    balances = compute_running_balances(ordered)
    assert balances == [1000.0, 7200.0, 6800.0]

    deltas = compute_step_deltas(ordered)
    assert deltas == [0.0, 5200.0, -5800.0]

    enriched = enrich_sequence(
        ordered, anomaly_threshold=5000.0, spike_delta_threshold=3000.0
    )
    assert enriched[0]["is_anomaly"] is False
    assert enriched[1]["is_anomaly"] is True
    assert "High value" in (enriched[1]["anomaly_reason"] or "")
    assert "Step spike" in (enriched[1]["anomaly_reason"] or "")
    assert enriched[2]["is_anomaly"] is True
    assert "Step spike" in (enriched[2]["anomaly_reason"] or "")


def test_pagination_with_islice() -> None:
    """Verify itertools.islice pagination slices expected windows."""
    items = [{"id": i} for i in range(1, 11)]
    assert [item["id"] for item in paginate_records(items, page=1, page_size=4)] == [1, 2, 3, 4]
    assert [item["id"] for item in paginate_records(items, page=3, page_size=4)] == [9, 10]
    assert paginate_records(items, page=4, page_size=4) == []


def test_empty_inputs_and_anomaly_threshold_adjustment() -> None:
    """Verify pipeline handles empty lists and threshold sensitivity cleanly."""
    empty_resp = analyze_transactions(FilterRequest(transactions=[]))
    assert empty_resp.total_filtered == 0
    assert empty_resp.summary.total_amount == 0.0
    assert empty_resp.summary.anomaly_share_pct == 0.0

    txs = [
        TransactionIn(
            date="2026-04-01",
            description="Mid Deal",
            category="Consulting",
            type="sale",
            amount=3500.0,
        )
    ]
    strict_resp = analyze_transactions(
        FilterRequest(transactions=txs, anomaly_threshold=3000.0, only_anomalies=True)
    )
    assert strict_resp.total_filtered == 1
    assert strict_resp.summary.flagged_count == 1

    relaxed_resp = analyze_transactions(
        FilterRequest(transactions=txs, anomaly_threshold=4000.0, only_anomalies=True)
    )
    assert relaxed_resp.total_filtered == 0


def test_sample_csv_quarantine_line_numbers() -> None:
    """Verify sales_sample.csv catches dirty rows with exact file line numbers."""
    valid, quarantine = ingest_file_path(SAMPLE_CSV)
    assert len(valid) == 15
    assert [entry.line_number for entry in quarantine] == [7, 11, 15, 19, 21]

    reasons = " | ".join(entry.reason for entry in quarantine)
    assert "Missing date" in reasons
    assert "Amount must be greater than 0" in reasons
    assert "Non-numeric amount" in reasons
    assert "Invalid transaction type" in reasons
    assert "Invalid date" in reasons


def test_sample_json_ingestion_and_quarantine() -> None:
    """Verify expenses_sample.json parses valid objects and quarantines bad ones."""
    valid, quarantine = ingest_file_path(SAMPLE_JSON)
    assert len(valid) == 8
    assert [entry.line_number for entry in quarantine] == [6, 9]


def test_xlsx_ingestion_with_dirty_rows() -> None:
    """Verify .xlsx workbook parsing and quarantine line tracking from row 2."""
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.append(["date", "description", "category", "channel", "type", "amount"])
    ws.append(["2026-05-01", "Clean Cloud Invoice", "Cloud Infrastructure", "Direct", "expense", 920.5])
    ws.append([None, "Missing Date Excel Row", "Operations", "Online", "expense", 150.0])
    ws.append(["2026-05-03", "Negative Excel Row", "SaaS Revenue", "Direct", "sale", -50.0])

    buf = io.BytesIO()
    wb.save(buf)
    valid, quarantine = ingest_file_bytes(buf.getvalue(), "ledger.xlsx")

    assert len(valid) == 1
    assert valid[0]["amount"] == 920.5
    assert [q.line_number for q in quarantine] == [3, 4]


def test_empty_and_invalid_file_ingestion() -> None:
    """Verify empty files return no errors and bad extensions raise ValueError."""
    valid, quarantine = ingest_file_bytes(b"date,description,category,channel,type,amount\n", "empty.csv")
    assert valid == []
    assert quarantine == []

    with pytest.raises(ValueError, match="Unsupported file type"):
        ingest_file_bytes(b"plain text", "notes.txt")


def test_api_endpoints_end_to_end() -> None:
    """Verify /, /api/health, /api/sample, /api/upload, /api/analyze, and /api/export."""
    assert client.get("/").status_code == 200
    assert client.get("/api/health").json() == {"status": "ok"}

    sample_resp = client.get("/api/sample")
    assert sample_resp.status_code == 200
    sample_data = sample_resp.json()
    assert sample_data["valid_count"] == 15
    assert sample_data["quarantine_count"] == 5

    csv_payload = (
        "date,description,category,channel,type,amount\n"
        "2026-07-01,API Upload Deal,SaaS Revenue,Direct,sale,6500\n"
        "2026-07-02,Bad Row,Operations,Online,expense,-12\n"
    ).encode("utf-8")
    upload_resp = client.post(
        "/api/upload",
        files={"file": ("batch.csv", csv_payload, "text/csv")},
    )
    assert upload_resp.status_code == 200
    assert upload_resp.json()["valid_count"] == 1
    assert upload_resp.json()["quarantine_count"] == 1

    bad_upload = client.post(
        "/api/upload",
        files={"file": ("bad.pdf", b"%PDF-1.4", "application/pdf")},
    )
    assert bad_upload.status_code == 400

    analyze_resp = client.post(
        "/api/analyze",
        json={
            "transactions": sample_data["analysis"]["transactions"],
            "category": "SaaS Revenue",
            "only_anomalies": True,
        },
    )
    assert analyze_resp.status_code == 200
    analyzed = analyze_resp.json()
    assert analyzed["total_filtered"] >= 2
    assert all(row["category"] == "SaaS Revenue" for row in analyzed["transactions"])
    assert all(row["is_anomaly"] is True for row in analyzed["transactions"])

    full_resp = client.post(
        "/api/analyze",
        json={"transactions": sample_data["analysis"]["transactions"]},
    )
    assert full_resp.status_code == 200
    full_summary = full_resp.json()["summary"]
    assert full_summary["profit_margin_pct"] > 0
    assert full_summary["sales_count"] > 0
    assert full_summary["expense_count"] > 0
    assert full_summary["mom_profit_change_pct"] is not None

    export_resp = client.post(
        "/api/export",
        json={"transactions": sample_data["analysis"]["transactions"]},
    )
    assert export_resp.status_code == 200
    assert 'filename="cleaned_ledger.csv"' in export_resp.headers["content-disposition"]

    rows = list(csv.DictReader(io.StringIO(export_resp.text)))
    assert len(rows) == 15
    assert set(rows[0].keys()) >= {
        "id",
        "date",
        "description",
        "category",
        "channel",
        "type",
        "currency",
        "amount",
        "signed_amount",
        "running_balance",
        "step_delta",
        "is_anomaly",
    }


def test_currency_validation_and_quarantine() -> None:
    """Verify valid currencies normalize to uppercase and invalid codes quarantine."""
    csv_bytes = (
        "date,description,category,channel,type,currency,amount\n"
        "2026-08-01,Mumbai Enterprise Deal,SaaS Revenue,Direct,sale,inr,4500\n"
        "2026-08-02,Berlin Cloud Bill,Cloud Infrastructure,Online,expense,EUR,620\n"
        "2026-08-03,Bad Currency Row,Operations,Direct,expense,12X,100\n"
    ).encode("utf-8")

    valid, quarantine = ingest_file_bytes(csv_bytes, "multi_currency.csv")
    assert [row["currency"] for row in valid] == ["INR", "EUR"]
    assert len(quarantine) == 1
    assert quarantine[0].line_number == 4
    assert "currency" in quarantine[0].reason.lower()

    export_resp = client.post("/api/export", json={"transactions": valid})
    assert export_resp.status_code == 200
    exported_rows = list(csv.DictReader(io.StringIO(export_resp.text)))
    assert [row["currency"] for row in exported_rows] == ["INR", "EUR"]


def test_real_world_multisheet_xlsx_and_inr_csv_ingestion() -> None:
    """Verify multi-sheet Excel with summary sheet + banner, DD/MM/YYYY dates, and ₹ amounts."""
    wb = openpyxl.Workbook()
    summary_ws = wb.active
    summary_ws.title = "Summary"
    summary_ws.append(["LedgerFlow — Fake Expense Test Dataset (INR)"])
    summary_ws.append([])
    summary_ws.append(["Category", "Total (₹)", "Count"])
    summary_ws.append(["Food & Dining", "₹1,250.00", 1])

    tx_ws = wb.create_sheet("Transactions")
    tx_ws.append(["Monthly Expenses Export"])
    tx_ws.append(["Date", "Item", "Category", "Payment Method", "Amount (₹)"])
    tx_ws.append(["18/12/2026", "Team Lunch", "Food & Dining", "UPI", "₹1,250.50"])
    tx_ws.append(["19-Dec-2026", "Cloud Server", "Operations", "Corporate Card", "Rs. 2,400"])

    buf = io.BytesIO()
    wb.save(buf)
    valid_xlsx, q_xlsx = ingest_file_bytes(buf.getvalue(), "ledgerflow_expense_test_inr.xlsx")
    assert len(q_xlsx) == 0
    assert len(valid_xlsx) == 2
    assert valid_xlsx[0]["date"] == "2026-12-18"
    assert valid_xlsx[0]["type"] == "expense"
    assert valid_xlsx[0]["currency"] == "INR"
    assert valid_xlsx[0]["amount"] == 1250.5
    assert valid_xlsx[1]["date"] == "2026-12-19"
    assert valid_xlsx[1]["amount"] == 2400.0

    csv_banner = (
        "LedgerFlow Export 2026\n"
        "Transaction Date,Memo,Category,Mode,Kind,Value\n"
        "21/12/2026,Enterprise Retainer,SaaS Revenue,Wire Transfer,income,\"₹15,000.00\"\n"
    ).encode("utf-8")
    valid_csv, q_csv = ingest_file_bytes(csv_banner, "report_inr.csv")
    assert len(q_csv) == 0
    assert len(valid_csv) == 1
    assert valid_csv[0]["date"] == "2026-12-21"
    assert valid_csv[0]["type"] == "sale"
    assert valid_csv[0]["currency"] == "INR"
    assert valid_csv[0]["amount"] == 15000.0


def test_decimal_precision_and_negative_net_month() -> None:
    """Verify exact Decimal math eliminates float drift and handles loss months accurately."""
    from pydantic import ValidationError

    txs = [
        TransactionIn(
            date="2026-01-05",
            description="Micro Sale A",
            category="SaaS Revenue",
            type="sale",
            currency="USD",
            amount=0.10,
        ),
        TransactionIn(
            date="2026-01-12",
            description="Micro Sale B",
            category="SaaS Revenue",
            type="sale",
            currency="USD",
            amount=0.20,
        ),
        TransactionIn(
            date="2026-02-04",
            description="Heavy Spend",
            category="Operations",
            type="expense",
            currency="USD",
            amount=1.00,
        ),
    ]
    res = analyze_transactions(FilterRequest(transactions=txs, start_date="", end_date=""))
    assert res.summary.total_sales == 0.3
    assert res.summary.total_expenses == 1.0
    assert res.summary.net_balance == -0.7
    assert res.transactions[0].running_balance == 0.1
    assert res.transactions[1].running_balance == 0.3
    assert res.transactions[2].running_balance == -0.7
    assert [m.net_amount for m in res.summary.monthly_series] == [0.3, -1.0]
    assert [m.cumulative_net_balance for m in res.summary.monthly_series] == [0.3, -0.7]

    with pytest.raises(ValidationError):
        FilterRequest(transactions=[], start_date="not-a-date")

    with pytest.raises(ValidationError):
        TransactionIn(
            date="2026-01-01",
            description="Overflow",
            category="Ops",
            type="sale",
            amount=1e13,
        )

