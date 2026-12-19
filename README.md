<div align="center">

  <img src="docs/images/ledgerflow-banner.jpg" alt="LedgerFlow banner" width="100%" />

  <br />

  <img src="frontend/assets/ledgerflow-icon.png" alt="LedgerFlow logo" width="56" height="56" />

  <h1>LedgerFlow</h1>

  <blockquote>
    <em>Clean numbers, clear margins, and your data stays on your own database.</em>
  </blockquote>

  <p>
    <img src="https://img.shields.io/badge/Python-3.11+-3776AB?style=flat-square&logo=python&logoColor=white" alt="Python 3.11+" />
    <img src="https://img.shields.io/badge/FastAPI-Backend-009688?style=flat-square&logo=fastapi&logoColor=white" alt="FastAPI" />
    <img src="https://img.shields.io/badge/SQLite-WAL_Persistence-003B57?style=flat-square&logo=sqlite&logoColor=white" alt="SQLite" />
    <img src="https://img.shields.io/badge/Encryption-AES--256--GCM-111827?style=flat-square" alt="AES-256-GCM" />
    <img src="https://img.shields.io/badge/Charts-Zero--CDN_3D_SVG-2563EB?style=flat-square" alt="Zero-CDN 3D SVG Charts" />
    <img src="https://img.shields.io/badge/Currencies-150+_ISO_4217-0F766E?style=flat-square" alt="150+ currencies" />
  </p>

  <p>
    <a href="https://ledgerflow.kushagra-ledgerflow.workers.dev">Live Demo</a> ·
    <a href="#what-is-ledgerflow">Overview</a> ·
    <a href="#why-ledgerflow-stands-out">Why it is better</a> ·
    <a href="#key-features">Features</a> ·
    <a href="#problems-we-ran-into-and-how-we-fixed-them">Problems faced</a> ·
    <a href="#quickstart">Quickstart</a> ·
    <a href="#cloudflare-deployment">Deploy procedure</a> ·
    <a href="#post-to-github">Post to GitHub</a>
  </p>

</div>

---

## What is LedgerFlow

LedgerFlow is a self-hosted sales and expense ledger built for freelancers, small businesses, and developers who deal with messy CSV, Excel, and JSON exports.

Drop in a spreadsheet or enter transactions by hand. LedgerFlow validates every row, quarantines broken records with exact line numbers instead of crashing, converts mixed world currencies into one chosen display currency, computes exact balances with Python `Decimal` math, and renders interactive 3D charts right in the browser with no external chart CDN.

When you are ready for deeper reporting, export a formula-safe `cleaned_ledger.csv` straight into Power BI Desktop or Excel.

---

## Why LedgerFlow stands out

| Area | Spreadsheets (Excel / Sheets) | Typical SaaS bookkeeping tools | Ad-hoc Python notebooks | **LedgerFlow** |
| :--- | :--- | :--- | :--- | :--- |
| **Dirty upload handling** | Bad dates or negative rows quietly break formulas | Often rejects the entire upload | Fails mid-script unless you write custom parsers | Quarantines bad rows with exact line numbers and keeps every valid row |
| **Financial precision** | Floating-point quirks across mixed imports | Hidden behind closed logic | Easy to drift if using raw `float` | Exact `decimal.Decimal` (`ROUND_HALF_UP`) across totals, deltas, and FX |
| **Multi-currency** | Manual lookup tables that go stale | Often locked behind higher paid tiers | Manual API wiring | 150+ ISO 4217 currencies converted to one live display currency |
| **Chart rendering & privacy** | Static unless heavily configured | Heavy JS bundles and third-party trackers | Static PNG plots | Local, offline-ready, interactive 3D SVG charts (drag & scroll to orbit) |
| **Self-hosting & control** | Local files only, no web auth | Vendor lock-in and monthly fees | No UI, no multi-user auth | FastAPI + SQLite + AES-256-GCM field encryption + optional Cloudflare deploy |
| **File history control** | Duplicated tabs and versions | Hard to temporarily pause one import | Manual folder juggling | Dedicated **Files** history card to pause, resume, or delete individual imports |

---

## Key features

- **Clean empty start, instant reveal:** Opens to a dark snowfall upload hero with zero clutter or dummy rows. Uploading a CSV, Excel (`.xlsx`), or JSON file immediately reveals KPIs, 3D charts, category shares, and recent activity.
- **Line-accurate quarantine log:** Flags missing dates, impossible calendar dates (like `2026-02-30`), negative/non-numeric amounts, invalid currencies, and extra columns without silently dropping good records.
- **Multi-format header intelligence:** Reads real-world CSV and multi-sheet `.xlsx` exports that contain title banners, `DD/MM/YYYY` dates, synonym headers (`Memo`, `Item`, `Payment Method`, `Amount (₹)`), and currency prefixes (`₹`, `$`, `€`, `Rs.`).
- **Exact `Decimal` sequence engine (`backend/pipeline.py`):** Uses `itertools.accumulate`, `itertools.pairwise`, `itertools.islice`, and composable higher-order predicates (`compose_filters`) for running balances, step-delta anomaly checks, monthly profit series, and fast pagination.
- **Interactive 3D charts with zero CDNs (`frontend/charts.js`):**
  - **3D prism bar-and-line charts** (`Revenue, expenses & net profit` and `Cumulative profit growth`) on hairline grids, where each bar top slopes seamlessly along its trend line.
  - **Interactive 3D pie charts** (`Sales vs expenses pie` and `Channel breakdown pie`): drag in any direction to rotate 360°, tilt to inspect the top, side cylinder walls, and bottom rim, or click and scroll to spin with smooth damping.
  - **Full-width category grid** directly below the charts so every category gets even spacing with aligned tabular figures.
  - **3D scroll-reveal transitions** respecting `prefers-reduced-motion`.
- **150+ world currencies:** Switch the navbar symbol picker at any time; mixed-currency ledgers convert live through USD-pivoted exchange rates with offline fallback.
- **Multi-file history & pause toggles:** Inspect when each file was added, temporarily pause/resume any upload using a single toggle, or permanently remove a file and its linked rows.
- **Security built into the core:** Salted `scrypt` password hashing, 6-digit email verification with live `.env` Gmail SMTP reload, PKCE Google OAuth 2.0, `HttpOnly` + `SameSite=Lax` sessions, constant-time CSRF verification, per-user IDOR isolation, AES-256-GCM encryption at rest (`LEDGERFLOW_ENCRYPTION_KEY`), forced HTTPS redirects with HSTS, AI/chatbot crawler blocking, API rate limiting, and optional Cloudflare Turnstile verification.
- **Light & Dark themes + mobile drawer:** Defaults to obsidian dark mode with a crisp light mode toggle and responsive mobile menu down to `360px`.
- **Power BI & CSV export:** Streams formula-injection-safe `cleaned_ledger.csv` paired with ready-made Power Query (`M`) and DAX measures in `powerbi/`.

---

## Architecture

```mermaid
flowchart LR
    subgraph Client["Browser (Zero-CDN Vanilla UI)"]
        UI["HTML5 / CSS3 3D Scroll UI<br/>Responsive Navbar & Modals"]
        SVG["charts.js<br/>3D Prism Bars + Interactive 3D Pies"]
    end

    subgraph Edge["Optional Cloudflare Edge"]
        CF["Workers + Containers<br/>Force HTTPS · Bot Block · HSTS"]
    end

    subgraph API["Python FastAPI Backend"]
        SEC["security.py<br/>scrypt · CSRF · AES-256-GCM · Turnstile"]
        ING["ingestion.py + models.py<br/>CSV / XLSX / JSON + Quarantine Log"]
        PIPE["pipeline.py + currencies.py<br/>Decimal Math · FX · itertools"]
        DB["database.py<br/>Parameterized SQLite (WAL)"]
    end

    UI <--> SVG
    UI <--> CF
    CF <--> API
    ING --> PIPE
    SEC --> DB
    PIPE --> DB
```

---

## Problems we ran into and how we fixed them

1. **External chart CDN blocked by strict CSP and offline use**
   - *Problem:* A strict `Content-Security-Policy` (`script-src 'self'`) and flaky external networks prevented CDN chart libraries from loading in external browsers.
   - *Fix:* Replaced external chart scripts with a self-contained SVG 3D rendering engine (`frontend/charts.js`) that draws gridded 3D prism bars, animated slope-matched trend lines, and drag-rotatable 3D pie charts completely offline.

2. **Flat bar corners poking above trend lines**
   - *Problem:* Rectangular bars sitting under a diagonal trend line protruded past the dot line on rising or falling segments.
   - *Fix:* Computed interpolated left and right top vertices (`computeSlopeCoords`) along the incoming and outgoing line segments so every bar top aligns flush with the connecting dot line.

3. **Binary floating-point drift in financial totals**
   - *Problem:* Summing values like `0.10 + 0.20` and running FX conversions with raw Python `float` introduced subtle rounding errors (`0.30000000000000004`).
   - *Fix:* Converted internal pipeline totals, running balances, step deltas, monthly aggregates, and currency conversions to `decimal.Decimal` quantized with `ROUND_HALF_UP`.

4. **Messy real-world Excel and CSV files**
   - *Problem:* Real exports include summary sheets, banner rows above the table header, `DD/MM/YYYY` dates, and symbols like `₹` or `Rs.` inside column names and amounts.
   - *Fix:* Built automatic multi-sheet header detection, synonym mapping, flexible date parsing, and unit-stripping amount parsers while preserving exact file line numbers in the quarantine log.

5. **Multi-tenant transaction ID collisions**
   - *Problem:* Two different users importing files with the same client transaction ID (`tx-001`) conflicted under a single-column primary key.
   - *Fix:* Migrated `transactions` to a composite `(user_id, id)` primary key with an automatic legacy migration routine (`_migrate_transactions_pk_if_needed`) that preserves existing `source_id` links.

6. **SMTP configuration friction and navbar clipping**
   - *Problem:* Users needed a single-sender Gmail App Password setup without leaking OTP codes to HTTP responses or restarting after every `.env` edit, and wide nav controls clipped on smaller laptop/phone viewports.
   - *Fix:* Added live `.env` fallback reads inside `_get_mail_setting` with zero OTP exposure in API responses, plus responsive breakpoints and a collapsible mobile menu drawer.

---

## How we built it & languages used

- **Python 3.11+:** Core backend (`FastAPI`, `Uvicorn`, `Pydantic`, `pandas`, `openpyxl`, `httpx`, `cryptography`, `python-dotenv`, `pytest`).
- **JavaScript (ES2022, zero frameworks):** SPA hash routing, interactive DOM state, custom dropdowns, 6-box OTP entry, file history controls, scroll reveals, and the custom 3D SVG chart engine (`charts.js`).
- **HTML5 & CSS3:** Semantic multi-page views, CSS custom properties for Light/Dark theming, 3D CSS perspective scroll transitions, responsive Grid/Flexbox layouts, and keyframes with `prefers-reduced-motion` support.
- **SQL (SQLite with WAL mode):** Parameterized queries across `users`, `sessions`, `email_verifications`, `email_outbox`, `transactions`, `quarantine_logs`, and `upload_files`.
- **Power Query (M) & DAX:** Ready-to-use Power BI ingestion and measure definitions under `powerbi/`.
- **Cloudflare Workers + D1 (`worker/ledgerflow-worker.mjs`, `worker/currencies.mjs`):** Native always-on edge backend running 24/7 with D1 SQLite persistence, Web Crypto PBKDF2 + AES-256-GCM field encryption, D1-backed rate limiting, forced HTTPS, HSTS, strict CSP, and AI/scanner bot blocking.
- **TypeScript & Dockerfile (optional container mode):** Typed `cloudflare.config.ts`, `worker/index.ts`, and non-root `Dockerfile` for running the Python FastAPI backend inside Cloudflare Containers.

---

## Security, encryption & HTTPS

| Layer | Implementation |
| :--- | :--- |
| **Passwords** | Salted memory-hard `scrypt` (`n=16384, r=8, p=1`), constant-time verification, dummy hash check against timing enumeration, 5-attempt lockout |
| **Encryption at rest** | Optional **AES-256-GCM** (`enc:v1:<nonce>:<ciphertext>`) for `transactions.description` and `email_outbox` rows via `LEDGERFLOW_ENCRYPTION_KEY` (backward-compatible with existing plaintext rows) |
| **Transport security** | Forced **HTTP → HTTPS `301` redirect** (honoring `X-Forwarded-Proto`) when `FORCE_HTTPS=true` or `ENV=production`, plus `Strict-Transport-Security` (2 years, `includeSubDomains`, `preload`) |
| **Session & CSRF** | Server-side SHA-256-hashed sessions, `HttpOnly`, `SameSite=Lax`, `Secure` cookies over HTTPS, constant-time `X-CSRF-Token` validation, automatic expired-session pruning |
| **Bot & scraper defense** | `/robots.txt` disallowing AI/chatbot crawlers and `/api/`, `X-Robots-Tag: noindex, nofollow, noarchive` on APIs, `403` block for known AI/scanner user-agents, bounded thread-safe rate limiters (`25/min` auth, `120/min` API), optional **Cloudflare Turnstile** verification |
| **Input & upload safety** | `5 MB` upload cap, `10,000`-row cap across CSV/XLSX/JSON, `.xlsx` zip-bomb / encryption / path-traversal checks, magic-byte avatar validation (blocks SVG XSS), CSV formula-injection neutralization (including whitespace-prefixed formulas), strict CSP |

---

## Folder tree

```text
ledgerflow/
├── backend/
│   ├── __init__.py
│   ├── currencies.py           # 150+ ISO 4217 catalog & Decimal FX conversion
│   ├── database.py             # Parameterized SQLite (WAL), AES field hooks & migrations
│   ├── ingestion.py            # CSV / XLSX / JSON readers, zip guards & quarantine log
│   ├── main.py                 # FastAPI routes, HTTPS/HSTS, bot defense, OAuth & APIs
│   ├── models.py               # Pydantic schemas and strict input validators
│   ├── pipeline.py             # Exact Decimal sequence analytics & composable filters
│   └── security.py             # scrypt, AES-256-GCM, CSRF, Turnstile, SMTP & rate limit
├── frontend/
│   ├── assets/
│   │   └── ledgerflow-icon.png # Brand icon & favicon
│   ├── app.js                  # Routing, auth/OTP, file history, scroll reveal & FX UI
│   ├── charts.js               # Zero-CDN 3D prism bar-line & interactive 3D pie charts
│   ├── index.html              # Semantic views, navbar, modals & mobile drawer
│   └── style.css               # Theme tokens, borderless surfaces, 3D scroll motion
├── worker/
│   ├── currencies.mjs          # 153 ISO 4217 currencies for Cloudflare Workers edge
│   ├── ledgerflow-worker.mjs   # Native Cloudflare Workers + D1 backend (live deployment)
│   └── index.ts                # Optional Cloudflare Containers proxy Worker
├── powerbi/
│   ├── dax_measures.md         # DAX measures for KPIs, trends & anomalies
│   ├── power_query.m           # Power Query (M) import script
│   └── README.md               # Power BI Desktop setup guide
├── sample_data/
│   ├── expenses_sample.json    # Sample JSON dataset with intentional bad rows
│   └── sales_sample.csv        # Sample CSV dataset with intentional bad rows
├── docs/images/
│   ├── ledgerflow-banner.jpg   # Repository header banner
│   ├── dashboard-overview.png
│   ├── dashboard-ledger-table.png
│   ├── powerbi-dashboard-dark.png
│   └── powerbi-dashboard-light.png
├── tests/
│   ├── test_pipeline.py        # Decimal math, ingestion, filter & export tests
│   └── test_security_and_db.py # Auth, encryption, HTTPS, bots, CSRF & IDOR tests
├── cloudflare.config.ts        # Typed Cloudflare CLI (cf) container & observability config
├── Dockerfile                  # Non-root production container image for FastAPI
├── .dockerignore
├── .env.example                # Safe template for OAuth, SMTP, HTTPS, encryption & Turnstile
├── .gitignore
├── requirements.txt
└── README.md
```

---

## Requirements

- **Python** `3.11+` (local dev and tests)
- **Optional for live OAuth/Email/Encryption:** Gmail App Password (SMTP), Google Cloud OAuth 2.0 Web Client, and a generated `LEDGERFLOW_ENCRYPTION_KEY`
- **Optional for Cloudflare deployment:** **Node.js `22.18+`**, **`cf` CLI**, **Docker** (running), and a **Cloudflare account**

---

## Quickstart

### 1. Clone and install

```bash
git clone <your-repo-url>
cd ledgerflow
python -m venv .venv
```

Activate your virtual environment:

- **Windows (PowerShell):**
  ```powershell
  .\.venv\Scripts\Activate.ps1
  ```
- **macOS / Linux:**
  ```bash
  source .venv/bin/activate
  ```

Install dependencies:

```bash
pip install -r requirements.txt
```

### 2. Configure optional `.env`

Copy `.env.example` to `.env` (never commit `.env`):

```bash
cp .env.example .env
```

Generate a strong encryption key for SQLite fields:

```bash
python -c "import secrets; print(secrets.token_urlsafe(32))"
```

Paste it into `LEDGERFLOW_ENCRYPTION_KEY=` inside `.env`. Fill in `GOOGLE_CLIENT_ID`/`GOOGLE_CLIENT_SECRET` for Google sign-in, `SMTP_USER`/`SMTP_PASS` (Gmail App Password) for verification codes, and `TURNSTILE_SECRET_KEY` when enabling Cloudflare Turnstile.

### 3. Run the server

For local development with auto-reload:

```bash
uvicorn backend.main:app --reload
```

To keep the local Windows server running detached even after closing your terminal or editor:

```powershell
.\start_server.ps1   # starts hidden in background on http://127.0.0.1:8000
.\stop_server.ps1    # stops the background server cleanly
```

Open [http://127.0.0.1:8000](http://127.0.0.1:8000). API docs are available at [http://127.0.0.1:8000/docs](http://127.0.0.1:8000/docs) in development (disabled automatically when `ENV=production`).

### 4. Run automated tests

```bash
pytest -v
```

---

## Cloudflare deployment

**Live edge deployment:** [https://ledgerflow.kushagra-ledgerflow.workers.dev](https://ledgerflow.kushagra-ledgerflow.workers.dev)

LedgerFlow runs natively 24/7 on **Cloudflare Workers + D1 SQLite + Static Assets** (`worker/ledgerflow-worker.mjs` and `worker/currencies.mjs`), so it stays online even when your local machine is powered off. Routes use clean dash URLs (`/-home`, `/-upload`, `/-transactions`, `/-errors`, `/-powerbi`) with automatic rewriting from legacy `/#...` links.

### Step-by-step deployment procedure (Cloudflare Workers + D1)

1. **Create a D1 database** in Cloudflare (**Storage & Databases → D1 SQL Database → Create**), name it `ledgerflow-db`, and initialize the tables (`users`, `sessions`, `email_verifications`, `email_outbox`, `transactions`, `quarantine_logs`, `upload_files`, `rate_limits`).
2. **Generate an encryption secret** locally:
   ```bash
   python -c "import secrets; print(secrets.token_urlsafe(32))"
   ```
   Save it as a Worker secret named `LEDGERFLOW_ENCRYPTION_KEY` (never commit it to Git).
3. **Upload frontend static assets** (`frontend/index.html`, `frontend/style.css`, `frontend/charts.js`, `frontend/app.js`, `frontend/assets/ledgerflow-icon.png`) to Cloudflare Workers Static Assets with `run_worker_first: true` and `not_found_handling: "none"`.
4. **Deploy the Worker modules** (`worker/ledgerflow-worker.mjs` as main module + `worker/currencies.mjs`) with:
   - `DB` binding → your `ledgerflow-db` D1 database
   - `ASSETS` binding → Workers Static Assets
   - `keep_bindings: ["secret_text"]` on redeploys so `LEDGERFLOW_ENCRYPTION_KEY` is preserved
5. **Enable the `workers.dev` route or connect a custom domain:**
   - **Rename your `workers.dev` subdomain** (to remove your personal name from the URL): go to **Cloudflare Dashboard → Workers & Pages → Change** next to **Your subdomain** and pick an available name (such as `ledgerflow-app`, `ledgerflow-web`, or `ledgerflow-hq`). Your URL updates to `https://ledgerflow.<new-subdomain>.workers.dev`.
   - **Connect a custom domain (e.g. `www.ledgerflow.io`):** register the domain under **Domain Registration → Register Domains** (or add its DNS zone to Cloudflare), then open **Workers & Pages → `ledgerflow` → Settings → Domains & Routes → Add → Custom Domain** and enter `www.ledgerflow.io`. Cloudflare provisions SSL/TLS automatically.
6. **Verify security & endpoints after deploy:**
   - `http://<your-domain>/api/health` → `301` redirect to `https://...` with `Strict-Transport-Security`
   - `https://<your-domain>/api/health` → `200` `{"status":"ok","edge":"cloudflare-workers"}`
   - `https://<your-domain>/-home`, `/-upload`, `/-transactions`, `/-errors`, `/-powerbi` → `200` (`/-unknown` → `404`)
   - Request with `User-Agent: GPTBot/1.0` → `403`
7. **Add optional Worker secrets** (not required for guest CSV/JSON uploads):
   - `RESEND_API_KEY` + `EMAIL_FROM` for live HTTPS email verification codes
   - `GOOGLE_CLIENT_ID` + `GOOGLE_CLIENT_SECRET` (+ `GOOGLE_REDIRECT_URI` set to `https://<your-domain>/api/auth/google/callback`) for Google OAuth PKCE
   - `TURNSTILE_SECRET_KEY` for Cloudflare Turnstile verification

> **Note:** The edge Worker supports `.csv` and `.json` uploads. For `.xlsx` Excel uploads, use the local Python FastAPI backend or the Cloudflare Containers option below.

### Security enforced at the edge
Forced HTTP → HTTPS `301` redirect, `Strict-Transport-Security` (2 years, `includeSubDomains`, `preload`), strict `Content-Security-Policy`, `X-Frame-Options: DENY`, `COOP`/`CORP: same-origin`, `X-Robots-Tag: noindex`, `/robots.txt`, `/.well-known/security.txt`, AI/scanner bot blocking (`403`), D1-backed rate limiting (`25/min` auth, `120/min` API), PBKDF2-SHA-256 (`100,000` iterations), and AES-256-GCM field encryption (`LEDGERFLOW_ENCRYPTION_KEY`).

### Alternative: Cloudflare Containers (full Python FastAPI + `.xlsx`)

If you also want `.xlsx` uploads inside Cloudflare, the included bundle can run FastAPI inside **Cloudflare Containers** behind `worker/index.ts`:

```bash
# 1. Install Cloudflare CLI (requires Node.js 22.18+)
npm install --global cf

# 2. Authenticate with your Cloudflare account
cf auth login

# 3. Preview and deploy (requires Docker running locally)
cf deploy --secrets-file .env
```

Post-deploy checklist in the Cloudflare dashboard:
1. Enable **SSL/TLS → Edge Certificates → Always Use HTTPS**.
2. Enable **Security → Bots → Bot Fight Mode** (or WAF Custom Rules).
3. Create a **Cloudflare Turnstile** widget for your domain and set `TURNSTILE_SECRET_KEY` (allow `https://challenges.cloudflare.com` in CSP if embedding the frontend widget).
4. Set `GOOGLE_REDIRECT_URI` to `https://<your-domain>/api/auth/google/callback` in both secrets and Google Cloud Console.

---

## Post to GitHub

> **Important:** GitHub Pages only hosts static HTML/CSS/JS — it cannot run FastAPI, SQLite, or Cloudflare Workers secrets. Keep your **source code and README on GitHub**, and keep the **live app hosted on Cloudflare Workers**.

1. **Install Git** (if `git --version` fails):
   ```powershell
   winget install --id Git.Git -e --source winget
   ```
   *(Or install GitHub Desktop from https://desktop.github.com and publish the folder visually.)*
2. **Confirm secrets stay ignored** (`.env`, `data/`, `*.db`, `*.key`, `*.pem` are already listed in `.gitignore`):
   ```powershell
   cd C:\Users\Ashish\.gemini\antigravity\scratch\ledgerflow
   git init -b main
   git status
   ```
   Verify that **`.env`**, **`data/`**, and **`*.db`** do **not** appear in `git status`.
3. **Create a new empty repository on GitHub** (`https://github.com/new`):
   - Name it `ledgerflow`
   - Choose **Public** or **Private**
   - Leave **README**, **.gitignore**, and **License** unchecked (you already have them locally)
4. **Commit and push:**
   ```powershell
   git add .
   git commit -m "Initial LedgerFlow release with 3D charts and Cloudflare edge"
   git remote add origin https://github.com/<your-username>/ledgerflow.git
   git push -u origin main
   ```
5. **For future updates:**
   ```powershell
   git add .
   git commit -m "Describe your change"
   git push
   ```
6. **Optional — attach your live link on GitHub:** open your repo on GitHub → click the gear icon next to **About** → paste your live Cloudflare URL (or custom domain) into **Website** and save.

---

## Dashboard previews

### Overview
![LedgerFlow Overview](docs/images/dashboard-overview.png)

### Executive Report (Dark Mode)
![Executive Report Dark](docs/images/powerbi-dashboard-dark.png)

### Executive Report (Light Mode)
![Executive Report Light](docs/images/powerbi-dashboard-light.png)

### Transactions & Quarantine Filters
![Transactions Table](docs/images/dashboard-ledger-table.png)

---

## Power BI integration (`powerbi/`)

1. Export `cleaned_ledger.csv` from the dashboard (or `POST /api/export`).
2. Open **Power BI Desktop** → **Get Data** → **Blank Query** → **Advanced Editor**, paste [`powerbi/power_query.m`](powerbi/power_query.m), and point `FilePath` at your downloaded CSV.
3. Add the DAX measures from [`powerbi/dax_measures.md`](powerbi/dax_measures.md).
4. See [`powerbi/README.md`](powerbi/README.md) for the full report setup walkthrough.
