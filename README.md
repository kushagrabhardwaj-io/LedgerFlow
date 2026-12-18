# LedgerFlow

LedgerFlow is a lightweight sales and expense ledger for CSV, Excel, and JSON data. It validates imports, isolates broken rows for review, calculates totals and exchange-rate conversions, and presents interactive reports in the browser.

**Live app:** https://ledgerflow.ledgerflow-app.workers.dev

## Why LedgerFlow

- Imports CSV, JSON, and XLSX files with row-level quarantine reports.
- Uses exact decimal arithmetic for financial totals and running balances.
- Supports 150+ ISO 4217 currencies with live conversion and an offline fallback.
- Includes interactive, offline 3D charts with no external chart CDN.
- Keeps transactions isolated per user.
- Exports formula-safe cleaned ledger data for Excel and Power BI.

## First-time setup

LedgerFlow requires Python 3.11 or newer.

### 1. Clone the repository

```bash
git clone https://github.com/kushagrabhardwaj-io/LedgerFlow.git
cd LedgerFlow
```

### 2. Create a virtual environment

**macOS/Linux**

```bash
python3 -m venv .venv
source .venv/bin/activate
```

**Windows PowerShell**

```powershell
python -m venv .venv
.venv\Scripts\Activate.ps1
```

### 3. Install dependencies

```bash
python -m pip install --upgrade pip
pip install -r requirements.txt
```

### 4. Configure environment variables

Copy the example environment file:

```bash
cp .env.example .env
```

On Windows PowerShell:

```powershell
Copy-Item .env.example .env
```

The app runs locally with the default settings. Configure these optional features only when needed:

| Variable | Purpose |
| --- | --- |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | Google OAuth sign-in |
| `SMTP_USER` / `SMTP_PASS` | Gmail verification email delivery |
| `LEDGERFLOW_ENCRYPTION_KEY` | AES-256-GCM encryption for sensitive database fields |
| `TURNSTILE_SITE_KEY` / `TURNSTILE_SECRET_KEY` | Cloudflare Turnstile bot protection |

Generate an encryption key with:

```bash
python -c "import secrets; print(secrets.token_urlsafe(32))"
```

Never commit `.env` or real credentials.

### 5. Start LedgerFlow

```bash
uvicorn backend.main:app --reload
```

Open http://127.0.0.1:8000.

Interactive API documentation is available at http://127.0.0.1:8000/docs in development mode.

### 6. Run tests

```bash
pytest -v
```

## Try it with sample data

Upload the included CSV or JSON sample from `sample_data/` after starting the app. The samples include valid rows and intentionally invalid rows so you can see LedgerFlow's quarantine behavior.

## Project structure

```text
backend/       FastAPI application, database, ingestion, analytics, and security
frontend/      HTML, CSS, JavaScript, and the zero-CDN chart engine
worker/        Cloudflare Worker and edge/D1 deployment code
powerbi/       Power Query (M) and DAX report setup
sample_data/   CSV and JSON examples
docs/          Documentation and screenshots
tests/         Pipeline and security tests
```

## Security notes

- Passwords use salted `scrypt` hashing.
- Sessions use secure, HTTP-only cookies.
- CSRF checks protect state-changing requests.
- SQLite queries use parameters to prevent SQL injection.
- Optional AES-256-GCM field encryption is enabled with `LEDGERFLOW_ENCRYPTION_KEY`.
- Production deployments should use HTTPS and keep every credential in environment variables or a secret manager.

## Cloudflare deployment

The repository includes a native Cloudflare Worker setup in `worker/ledgerflow-worker.mjs`. It can use Cloudflare D1 for persistence and Workers Static Assets for the frontend.

Before deploying:

1. Create a D1 database named `ledgerflow-db`.
2. Add the database as a `DB` binding.
3. Upload the frontend assets as `ASSETS`.
4. Store `LEDGERFLOW_ENCRYPTION_KEY` as a Worker secret.
5. Add SMTP, Google OAuth, and Turnstile secrets only if those features are needed.

The local Python backend supports the full Excel `.xlsx` workflow. The edge Worker supports CSV and JSON uploads.

## Power BI

Export `cleaned_ledger.csv` from the app, then open Power BI Desktop and use the query in `powerbi/power_query.m`. Ready-made measures are available in `powerbi/dax_measures.md`.
