// LedgerFlow Power Query (M) Transformation Script
// Paste into Power BI Desktop -> Home -> Transform Data -> Advanced Editor
// Update FilePath below to point to your exported cleaned_ledger.csv

let
    FilePath = "C:\path\to\ledgerflow\cleaned_ledger.csv",
    RawCsv = Csv.Document(
        File.Contents(FilePath),
        [Delimiter = ",", Columns = 13, Encoding = 65001, QuoteStyle = QuoteStyle.Csv]
    ),
    PromotedHeaders = Table.PromoteHeaders(RawCsv, [PromoteAllScalars = true]),
    EnforcedTypes = Table.TransformColumnTypes(
        PromotedHeaders,
        {
            {"id", type text},
            {"date", type date},
            {"description", type text},
            {"category", type text},
            {"channel", type text},
            {"type", type text},
            {"currency", type text},
            {"amount", Currency.Type},
            {"signed_amount", Currency.Type},
            {"running_balance", Currency.Type},
            {"step_delta", Currency.Type},
            {"is_anomaly", type logical},
            {"anomaly_reason", type text}
        },
        "en-US"
    ),
    NormalizedFields = Table.TransformColumns(
        EnforcedTypes,
        {
            {"category", each Text.Trim(Text.Clean(_)), type text},
            {"channel", each Text.Trim(Text.Clean(_)), type text},
            {"type", each Text.Lower(Text.Trim(_)), type text}
        }
    ),
    AddedMonthKey = Table.AddColumn(
        NormalizedFields,
        "month",
        each Date.ToText([date], "yyyy-MM"),
        type text
    ),
    SortedChronologically = Table.Sort(AddedMonthKey, {{"date", Order.Ascending}})
in
    SortedChronologically
