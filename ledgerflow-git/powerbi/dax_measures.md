# LedgerFlow Power BI DAX Measures

These DAX measures power the **LedgerFlow Executive Report** connected to `cleaned_ledger.csv` (exported via `POST /api/export` or the web dashboard).

## 1. Core KPI Measures

```dax
Total Amount =
SUM(cleaned_ledger[amount])

Transaction Count =
COUNTROWS(cleaned_ledger)

Average Transaction =
AVERAGE(cleaned_ledger[amount])

Total Sales =
CALCULATE(
    [Total Amount],
    cleaned_ledger[type] = "sale"
)

Total Expenses =
CALCULATE(
    [Total Amount],
    cleaned_ledger[type] = "expense"
)

Net Profit =
[Total Sales] - [Total Expenses]

Profit Margin % =
DIVIDE(
    [Net Profit],
    [Total Sales],
    0
)

Net Ledger Balance =
SUM(cleaned_ledger[signed_amount])
```

## 2. Cumulative & Month-over-Month (MoM) Measures

```dax
Cumulative Amount =
CALCULATE(
    [Total Amount],
    FILTER(
        ALLSELECTED(cleaned_ledger),
        cleaned_ledger[date] <= MAX(cleaned_ledger[date])
    )
)

Cumulative Net Balance =
CALCULATE(
    [Net Ledger Balance],
    FILTER(
        ALLSELECTED(cleaned_ledger),
        cleaned_ledger[date] <= MAX(cleaned_ledger[date])
    )
)

Previous Month Amount =
CALCULATE(
    [Total Amount],
    DATEADD(cleaned_ledger[date], -1, MONTH)
)

MoM Change % =
VAR PrevMonth = [Previous Month Amount]
RETURN
IF(
    NOT ISBLANK(PrevMonth) && PrevMonth <> 0,
    DIVIDE([Total Amount] - PrevMonth, PrevMonth),
    BLANK()
)
```

> **Note:** For time-intelligence functions such as `DATEADD`, mark a dedicated Calendar table (or `cleaned_ledger[date]` when contiguous) as a Date Table in Power BI Desktop.

## 3. Anomaly & Audit Measures

```dax
Flagged Transactions =
CALCULATE(
    [Transaction Count],
    cleaned_ledger[is_anomaly] = TRUE()
)

Anomaly Share % =
DIVIDE(
    [Flagged Transactions],
    [Transaction Count],
    0
)

Flagged Amount =
CALCULATE(
    [Total Amount],
    cleaned_ledger[is_anomaly] = TRUE()
)
```
