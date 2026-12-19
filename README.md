<div align="center">

  <img src="https://ledgerflow.ledgerflow-app.workers.dev/static/readme/ledgerflow-banner-slim.jpg" alt="LedgerFlow banner" width="100%" />

  <br />

  <img src="https://ledgerflow.ledgerflow-app.workers.dev/static/readme/ledgerflow-icon.png" alt="LedgerFlow logo" width="56" height="56" />

  <h1>LedgerFlow</h1>

  <blockquote>Clean numbers, clear margins, and your data stays in your own database</blockquote>

  <p>
    <img src="https://img.shields.io/badge/Python-3.11+-3776AB?style=flat-square&logo=python&logoColor=white" alt="Python 3.11+" />
    <img src="https://img.shields.io/badge/FastAPI-Backend-009688?style=flat-square&logo=fastapi&logoColor=white" alt="FastAPI" />
    <img src="https://img.shields.io/badge/Cloudflare-Workers_%2B_D1-F38020?style=flat-square&logo=cloudflare&logoColor=white" alt="Cloudflare Workers and D1" />
    <img src="https://img.shields.io/badge/Encryption-AES--256--GCM-111827?style=flat-square" alt="AES-256-GCM" />
    <img src="https://img.shields.io/badge/Charts-Zero--CDN_3D_SVG-2563EB?style=flat-square" alt="Zero-CDN 3D SVG Charts" />
    <img src="https://img.shields.io/badge/Currencies-153_ISO_4217-0F766E?style=flat-square" alt="153 currencies" />
  </p>

  <p>
    <a href="https://ledgerflow.ledgerflow-app.workers.dev">Live Demo</a> ·
    <a href="#what-is-ledgerflow">Overview</a> ·
    <a href="#why-ledgerflow-stands-out">Comparison</a> ·
    <a href="#key-features">Features</a> ·
    <a href="#architecture">Architecture</a> ·
    <a href="#how-we-made-it-and-what-we-used">How we made it</a> ·
    <a href="#problems-we-faced-and-how-we-solved-them">Problems and fixes</a> ·
    <a href="#security-encryption-and-https">Security</a> ·
    <a href="#how-to-frame-it-on-github--your-resume">Resume framing</a>
  </p>

</div>

---

## What is LedgerFlow

LedgerFlow is a sales and expense ledger web app built for freelancers, small businesses, students, and developers who work with messy CSV, Excel, and JSON exports.

Real transaction files rarely show up clean. One export writes dates as `DD/MM/YYYY`, another slips in an impossible date like `2026-02-30`, and Excel sheets often put title banners above the actual header row. Currency columns mix symbols (`₹`, `$`, `€`, `Rs.`), blank or negative numbers land in amount fields, and separate files arrive in different currencies. In a normal spreadsheet, one bad row breaks a formula without warning. In many bookkeeping apps, one bad row rejects the entire upload.

LedgerFlow handles the full flow from raw export to readable report in one place:

1. **Empty start with one clear action:** Opening the app shows a dark upload screen with light snowfall and no fake rows. Nothing appears until you upload a file or add an entry.
2. **Row-by-row checks instead of full failures:** Every row is checked on import. Valid records go straight into the ledger. Broken rows move to the **Error Log** with their source filename, line number, and the reason they were skipped.
3. **One display currency across mixed files:** Each entry keeps its original amount and currency. When you switch the currency picker in the navbar (153 ISO 4217 currencies), totals, margins, charts, category shares, and tables convert into that currency using USD-pivoted rates with offline fallback.
4. **Exact money math:** The Python backend uses `decimal.Decimal` (`ROUND_HALF_UP`) and the Cloudflare Worker uses integer-cent `BigInt` math. Neither path relies on raw binary floats for sums, deltas, or exchange-rate conversions.
5. **Local 3D charts without external CDNs:** After upload, LedgerFlow draws 3D bar-and-line charts, interactive 3D pie charts you can drag or scroll to rotate, and a full-width category breakdown directly in SVG. No external chart library is required.
6. **File-level controls and Power BI export:** A **Files** history panel shows when each file was added and lets you pause, resume, or delete any file without affecting the rest. When you need deeper reporting, LedgerFlow exports a formula-safe `cleaned_ledger.csv` paired with Power Query (`M`) and DAX measures.

The live app runs on Cloudflare Workers and D1 SQLite behind forced HTTPS, HSTS, a strict Content Security Policy, AI/scanner bot filtering, rate limiting, per-user isolation, and AES-256-GCM field encryption.

---

## Why LedgerFlow stands out

| Area | Spreadsheets (Excel / Sheets) | Typical SaaS bookkeeping tools | Ad-hoc Python notebooks | **LedgerFlow** |
| :--- | :--- | :--- | :--- | :--- |
| **Dirty upload handling** | Bad dates or negative rows quietly break formulas | Often rejects the entire upload | Stops mid-script unless custom parsers are written | Sets bad rows aside with exact line numbers and keeps every valid row |
| **Financial precision** | Floating-point quirks across mixed imports | Hidden behind closed logic | Drifts when using binary `float` | Exact decimal / integer-cent math across totals, deltas, and FX |
| **Multi-currency** | Manual lookup tables that go stale | Often locked behind paid plans | Manual API wiring | 153 ISO 4217 currencies converted into one display currency |
| **Charts and privacy** | Static unless heavily configured | Large JS bundles and third-party trackers | Static image plots | Local, offline-ready, drag-rotatable 3D SVG charts |
| **Ownership and security** | Local files only, no accounts | Vendor lock-in and recurring fees | No UI, no multi-user auth | Isolated user accounts, encryption at rest, and edge deployment |
| **File history control** | Duplicated tabs and versions | Hard to pause one import | Manual folder juggling | **Files** panel to pause, resume, or delete individual imports |

---

## Key features

- **Empty upload hero:** Starts on a dark snowfall screen with one Upload button and no placeholder data. Uploading a file opens the KPI row, 3D charts, category grid, and recent entries.
- **Line-accurate Error Log:** Catches missing dates, impossible calendar dates (like `2026-02-30`), negative or non-numeric amounts, unknown currencies, and broken rows while preserving valid entries.
- **Flexible header detection:** Reads real CSV and multi-sheet `.xlsx` exports with title banners, `DD/MM/YYYY` dates, synonym headers (`Memo`, `Item`, `Payment Method`, `Amount (₹)`), and currency prefixes (`₹`, `$`, `€`, `Rs.`).
- **Exact sequence analytics (`backend/pipeline.py`):** Uses running accumulation, pairwise step-delta checks, sliced pagination, and composable filters to compute balances, margins, and anomalies.
- **Interactive 3D charts with zero CDNs (`frontend/charts.js`):**
  - **3D prism bar-and-line charts** (`Revenue, expenses & net profit` and `Cumulative profit growth`) on thin grids, with bar tops sloped to meet the connecting trend line.
  - **Interactive 3D pie charts** (`Sales vs expenses pie` and `Channel breakdown pie`): drag in any direction to turn 360 degrees, tilt to view top faces and side walls, or click and scroll to spin.
  - **Full-width category grid** placed below the charts with even spacing and aligned figures.
  - **3D scroll-reveal transitions** that honor `prefers-reduced-motion`.
- **153 world currencies:** Pick a display currency symbol from the compact navbar dropdown to convert mixed-currency ledgers through USD-pivoted rates with offline fallback.
- **Clean dash URLs:** Routes use `/-home`, `/-upload`, `/-transactions`, `/-errors`, and `/-powerbi`. Old `/#...` links rewrite automatically to `/-...`.
- **File history and pause toggles:** Track upload timestamps, pause or resume any single file, or delete a file along with its linked rows.
- **Dark and light themes plus mobile drawer:** Opens in dark mode with a light mode switch and a menu drawer that fits narrow phones through wide desktops.
- **Power BI and CSV export:** Streams formula-injection-safe `cleaned_ledger.csv` alongside Power Query (`M`) and DAX definitions in `powerbi/`.

---

## Architecture

```mermaid
flowchart LR
    subgraph Client["Browser (Zero-CDN Vanilla UI)"]
        UI["HTML5 / CSS3 3D Scroll UI<br/>Responsive Navbar & Modals"]
        SVG["charts.js<br/>3D Prism Bars + Interactive 3D Pies"]
    end

    subgraph Edge["Cloudflare Edge (Live 24/7)"]
        CF["Workers + D1 SQLite + Static Assets<br/>Force HTTPS · HSTS · Bot Block · Rate Limit"]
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

## How we made it and what we used

We built LedgerFlow in layers: the validation and math engine first, then the browser UI and SVG chart engine, then account security and database isolation, and finally a Cloudflare Workers + D1 version so the site stays online all day without needing a local computer running.

### 1. Financial core and file parsing (`Python 3.11+`, `FastAPI`, `Pydantic`, `pandas`, `openpyxl`)
- Defined strict `Pydantic` models to check dates, transaction types, categories, channels, currency codes, and numeric bounds before rows enter analytics or storage.
- Wrote readers for CSV, JSON, and multi-sheet Excel (`.xlsx`) files with header-row detection, column synonym matching, currency-symbol stripping, `.xlsx` zip-bomb/encryption/path-traversal checks, and a `10,000`-row limit.
- Built the analytics pipeline using Python's standard library (`decimal.Decimal`, `itertools.accumulate`, `itertools.pairwise`, `itertools.islice`) for running balances, month-over-month deltas, cumulative net profit, category shares, anomaly flags, and pagination.

### 2. Multi-currency catalog and conversion (`backend/currencies.py`, `worker/currencies.mjs`)
- Maintained a catalog of 153 ISO 4217 currencies with codes, names, and symbols.
- Added USD-pivoted live exchange-rate lookups with cached offline fallback rates so switching display currencies keeps working when external rate feeds cannot be reached.

### 3. Database and security (`SQLite WAL`, `cryptography`, Web Crypto API)
- Created parameterized tables for `users`, `sessions`, `email_verifications`, `email_outbox`, `transactions`, `quarantine_logs`, `upload_files`, and `rate_limits`, avoiding raw SQL string interpolation.
- Added authenticated **AES-256-GCM** field encryption (`enc:v1:<nonce>:<ciphertext>`) for sensitive text fields while staying compatible with older plaintext rows.
- Implemented salted `scrypt` password hashing on Python and `PBKDF2-SHA-256` (`100,000` iterations) on Cloudflare Workers, server-side hashed sessions (`HttpOnly`, `SameSite=Lax`, `Secure`), constant-time CSRF checks, per-user IDOR isolation, PKCE OAuth 2.0 sign-in, and 6-box email verification.

### 4. Browser UI and custom 3D charts (`HTML5`, `CSS3`, `JavaScript ES2022`)
- Skipped frontend frameworks and stuck to vanilla HTML, CSS, and ES2022 JavaScript to keep payloads small and stay compliant with strict Content Security Policy rules.
- Built CSS custom-property themes (dark by default, plus light mode), borderless surface spacing, a snowfall canvas backdrop, a responsive navbar with mobile drawer, a narrow symbol-only currency picker, and `IntersectionObserver`-driven `.reveal-3d` scroll animations.
- Wrote `frontend/charts.js` using SVG geometry and painter's-algorithm depth sorting to draw gridded 3D prism bars, animated slope-matched trend lines, and drag/scroll-rotatable 3D pie charts.

### 5. Serverless edge backend (`Cloudflare Workers`, `D1 SQLite`, `Workers Static Assets`)
<<<<<<< HEAD
- Ported the core API, currency catalog, CSV/JSON/Excel (`.xlsx`) parser, rate limiter, field encryption, and session/auth logic into `worker/ledgerflow-worker.mjs` and `worker/currencies.mjs` so the live app stays online globally with no local server needed.
- Routed static assets through the Worker (`run_worker_first`) so every page, dash route, and asset carries forced HTTPS redirects, HSTS, strict CSP, COOP/CORP headers, and AI/scanner bot blocking.
- Kept a container configuration (`cloudflare.config.ts`, `worker/index.ts`, `Dockerfile`) as an optional path for running the Python FastAPI backend inside Cloudflare Containers.
=======
- Ported the core API, currency catalog, CSV/JSON parser, rate limiter, field encryption, and session/auth logic into `worker/ledgerflow-worker.mjs` and `worker/currencies.mjs` so the live app stays online globally with no local server needed.
- Routed static assets through the Worker (`run_worker_first`) so every page, dash route, and asset carries forced HTTPS redirects, HSTS, strict CSP, COOP/CORP headers, and AI/scanner bot blocking.
- Kept a container configuration (`cloudflare.config.ts`, `worker/index.ts`, `Dockerfile`) as an optional path for running the Python FastAPI backend (including `.xlsx` uploads) in Cloudflare Containers.
>>>>>>> origin/main

### 6. Power BI handoff (`Power Query M`, `DAX`)
- Added Power Query (`M`) import logic and DAX KPI measures under `powerbi/` so exported CSVs open directly in Power BI Desktop.

### Stack summary

| Layer | Languages and technologies | Role in LedgerFlow |
| :--- | :--- | :--- |
| **Frontend and UI** | HTML5, CSS3, JavaScript (ES2022), SVG, Canvas | Multi-view app, dash routing, themes, snowfall hero, modals, mobile drawer |
| **Data visualization** | Custom SVG 3D geometry and painter's algorithm | Zero-CDN 3D prism bar-line charts and rotatable 3D pie charts |
| **Backend API** | Python 3.11+, FastAPI, Pydantic, Uvicorn | REST APIs, validation, ingestion, analytics, exports, OAuth, and email verification |
| **Data and math** | `decimal.Decimal`, `BigInt`, `pandas`, `openpyxl`, `itertools` | Exact currency math, spreadsheet parsing, quarantine checks, sequence analytics |
| **Database** | SQL (SQLite WAL and Cloudflare D1) | Parameterized multi-tenant ledger, file history, sessions, and rate limits |
| **Edge and hosting** | Cloudflare Workers, Static Assets, TypeScript, Docker | 24/7 edge serving, HTTPS/HSTS, bot defense, and optional container mode |
| **Security and crypto** | `cryptography` (AES-256-GCM), Web Crypto API, `scrypt`, PBKDF2 | Field encryption, password hashing, CSPRNG tokens, CSRF, and headers |
| **BI and testing** | Power Query (M), DAX, `pytest` | Power BI reporting bridge and automated pipeline/security checks |

---

## Problems we faced and how we solved them

### 1. External chart CDNs failed under strict CSP and offline use
- **Problem:** Third-party chart scripts from CDNs clashed with a strict `Content-Security-Policy` (`script-src 'self'`) and broke in browsers that blocked external scripts or lacked reliable connectivity.
- **How we solved it:** Dropped external chart CDNs and wrote a self-contained 3D SVG chart engine (`frontend/charts.js`). Charts render cleanly offline, switch colors with Dark and Light themes, and satisfy strict CSP.

### 2. Flat bar corners poked above diagonal trend lines
- **Problem:** Rectangular bars drawn underneath a rising or falling line chart left sharp top corners sticking above the connecting dot line.
- **How we solved it:** Calculated interpolated left and right top vertices (`computeSlopeCoords`) along the incoming and outgoing line segments so every bar top aligns flush with the line.

### 3. Binary floating-point drift in money calculations
- **Problem:** Summing decimal amounts with raw floats (like `0.10 + 0.20`) and multiplying across live FX rates created small rounding drift across large ledgers.
- **How we solved it:** Switched backend calculations to `decimal.Decimal` quantized with `ROUND_HALF_UP`, and used integer-cent `BigInt` math in the Cloudflare Worker.

### 4. Messy real-world CSV and Excel files
- **Problem:** User exports mix summary tabs, title banners above headers, `DD/MM/YYYY` dates, synonym column names, and currency symbols inside cells.
- **How we solved it:** Added multi-sheet scanning, automatic header detection, flexible date parsing, synonym mapping, and unit-stripping amount parsers. Unusable rows go into the **Error Log** with exact line numbers instead of vanishing.

### 5. Transaction ID collisions across accounts
- **Problem:** Two accounts importing files with the same transaction ID (`tx-001`) conflicted under a single-column primary key.
- **How we solved it:** Migrated `transactions` to a composite `(user_id, id)` primary key with an automatic migration path that preserves existing `source_id` file links and isolates every query by user.

### 6. Navbar clipping on narrower screens
- **Problem:** Putting nav links, currency selector, file history, theme toggle, and profile button in one row pushed `Sign in` past the right edge on smaller laptops and phones.
- **How we solved it:** Shrunk the currency selector to a narrow symbol dropdown, tightened breakpoints and padding, aligned icons evenly, and added a collapsible mobile drawer.

### 7. Edge runtime limits (PBKDF2 cap and no raw TCP SMTP)
- **Problem:** Cloudflare Workers caps Web Crypto PBKDF2 at `100,000` iterations and does not support raw TCP SMTP sockets.
- **How we solved it:** Set edge password hashing to `100,000`-iteration PBKDF2-SHA-256 with unique per-user salts, moved D1 upload writes into atomic `batch()` statements, kept `upload_files.valid_count` synced on deletes, and wired HTTPS email API support next to Google OAuth PKCE.

### 8. Hash URLs (`#home`) instead of clean dash URLs (`/-home`)
- **Problem:** Hash routes (`/#home`, `/#upload`) stayed invisible to servers on direct reloads and OAuth redirects.
- **How we solved it:** Switched routing to dash-prefixed paths (`/-home`, `/-upload`, `/-transactions`, `/-errors`, `/-powerbi`) with `pushState`/`popstate` history, added SPA fallbacks in FastAPI and the Worker (`404` on unknown routes), and kept automatic rewriting from legacy `/#...` links.

### 9. Subdomain TLS delay and public repo image paths
- **Problem:** Renaming the `workers.dev` subdomain to remove a personal name briefly caused TLS handshake failures while edge certificates issued. Also, relative image paths inside `README.md` break on GitHub if image folders are not yet uploaded at the exact same paths.
- **How we solved it:** Verified DNS/HTTP routing while waiting for `TLSv1.3` wildcard certificate issuance on `ledgerflow-app.workers.dev`, preserved the Worker encryption secret across redeploys, and served the README banner, logo, and preview screenshots directly over HTTPS from `/static/readme/` on Cloudflare with `Cross-Origin-Resource-Policy: cross-origin` so GitHub displays them immediately.

---

## Security, encryption and HTTPS

| Layer | Design |
| :--- | :--- |
| **Password hashing** | Salted `scrypt` (`n=16384, r=8, p=1`) on Python and PBKDF2-SHA-256 (`100,000` iterations, Web Crypto) on the Cloudflare edge, with constant-time checks, dummy verification against enumeration, and lockout protection |
| **Encryption at rest** | **AES-256-GCM** authenticated field encryption (`enc:v1:<nonce>:<ciphertext>`) for sensitive transaction descriptions and outbox payloads using a server-managed encryption secret kept outside source control |
| **Transport security** | Forced **HTTP to HTTPS `301` redirects** and `Strict-Transport-Security` (`max-age=63072000; includeSubDomains; preload`) |
| **Session and CSRF protection** | Server-side SHA-256-hashed sessions, `HttpOnly`, `SameSite=Lax`, `Secure` cookies over HTTPS, constant-time CSRF header checks, strict per-user IDOR isolation, and automatic expiry pruning |
| **Bot and scraper defense** | Restrictive `robots.txt` disallowing AI crawlers and API routes, `X-Robots-Tag: noindex, nofollow, noarchive` on APIs, `403` filtering for automated AI/scanner user-agents, bounded sliding-window rate limiting, and optional Turnstile verification |
| **Upload and output safety** | `5 MB` upload cap, `10,000`-row limit across tabular formats, `.xlsx` zip-bomb, encryption, and path-traversal checks, magic-byte avatar validation (blocking SVG XSS), formula-injection escaping on CSV exports, and strict Content Security Policy |
| **Secret hygiene** | Private runtime configuration, local databases, keys, and runtime logs stay out of version control via `.gitignore` |

---

## Folder tree

```text
ledgerflow/
├── backend/
│   ├── __init__.py
│   ├── currencies.py           # 153 ISO 4217 catalog and Decimal FX conversion
│   ├── database.py             # Parameterized SQLite (WAL), AES field hooks and migrations
│   ├── ingestion.py            # CSV / XLSX / JSON readers, zip guards and quarantine log
│   ├── main.py                 # FastAPI routes, HTTPS/HSTS, bot defense, OAuth and APIs
│   ├── models.py               # Pydantic schemas and input validators
│   ├── pipeline.py             # Exact Decimal sequence analytics and composable filters
│   └── security.py             # Password hashing, AES-256-GCM, CSRF, Turnstile and rate limits
├── frontend/
│   ├── assets/
│   │   └── ledgerflow-icon.png # Brand icon and favicon
│   ├── app.js                  # Routing, auth, file history, scroll reveal and FX UI
│   ├── charts.js               # Zero-CDN 3D prism bar-line and interactive 3D pie charts
│   ├── index.html              # Semantic views, navbar, modals and mobile drawer
│   └── style.css               # Theme tokens, borderless surfaces, 3D scroll motion
├── worker/
│   ├── currencies.mjs          # 153 ISO 4217 currencies for Cloudflare Workers edge
│   ├── ledgerflow-worker.mjs   # Native Cloudflare Workers + D1 backend (live deployment)
│   └── index.ts                # Optional Cloudflare Containers proxy Worker
├── powerbi/
│   ├── dax_measures.md         # DAX measures for KPIs, trends and anomalies
│   ├── power_query.m           # Power Query (M) import script
│   └── README.md               # Power BI integration notes
├── docs/images/
│   ├── ledgerflow-banner-slim.jpg # Slim repository header banner
│   ├── dashboard-overview.png
│   ├── dashboard-ledger-table.png
│   ├── powerbi-dashboard-dark.png
│   └── powerbi-dashboard-light.png
├── tests/
│   ├── test_pipeline.py        # Decimal math, ingestion, filter and export tests
│   └── test_security_and_db.py # Auth, encryption, HTTPS, bots, CSRF and IDOR tests
├── cloudflare.config.ts        # Edge container and observability configuration
├── Dockerfile                  # Non-root production container definition
├── .dockerignore
├── .gitignore
├── requirements.txt
└── README.md
```

---

## Requirements

- **Runtime:** Python `3.11+` for the FastAPI backend, or Cloudflare Workers + D1 for serverless edge hosting
- **Browser:** Any modern desktop or mobile browser supporting ES2022 and SVG
- **Optional external integrations:** OAuth 2.0 web credentials for social sign-in, an HTTPS email or SMTP relay for account verification messages, and a bot-challenge secret for form verification, all supplied privately through managed runtime secrets

---

## Deployment architecture

**Live edge deployment:** [https://ledgerflow.ledgerflow-app.workers.dev](https://ledgerflow.ledgerflow-app.workers.dev)

<<<<<<< HEAD
- **Always-on edge hosting (Cloudflare Workers + D1):** Serves static frontend assets, API routes, D1 SQLite persistence, forced HTTPS redirects, security headers, rate limiting, and bot filtering globally 24/7 with no local machine required. Supports `.csv`, `.xlsx`, and `.json` uploads natively at the edge.
- **Containerized full-stack option (Cloudflare Containers):** Runs the Python FastAPI backend inside a non-root container behind a lightweight edge proxy Worker.
=======
- **Always-on edge hosting (Cloudflare Workers + D1):** Serves static frontend assets, API routes, D1 SQLite persistence, forced HTTPS redirects, security headers, rate limiting, and bot filtering globally 24/7 with no local machine required. Supports `.csv` and `.json` uploads natively at the edge.
- **Containerized full-stack option (Cloudflare Containers):** Runs the Python FastAPI backend inside a non-root container behind a lightweight edge proxy Worker, adding `.xlsx` Excel upload support on Cloudflare.
>>>>>>> origin/main
- **Custom domain mapping:** Once a domain is registered and managed on Cloudflare DNS, it attaches directly as a Worker Custom Domain with automatic edge SSL/TLS certificates and no changes to application code.
- **GitHub hosting role:** Static repository hosts like GitHub Pages cannot run server-side APIs, databases, or private secrets. Source code and documentation live on GitHub, while the live application runs on Cloudflare.

---

## Dashboard previews

### Overview
![LedgerFlow Overview](https://ledgerflow.ledgerflow-app.workers.dev/static/readme/dashboard-overview.png)

### Executive Report (Dark Mode)
![Executive Report Dark](https://ledgerflow.ledgerflow-app.workers.dev/static/readme/powerbi-dashboard-dark.png)

### Executive Report (Light Mode)
![Executive Report Light](https://ledgerflow.ledgerflow-app.workers.dev/static/readme/powerbi-dashboard-light.png)

### Transactions and Quarantine Filters
![Transactions Table](https://ledgerflow.ledgerflow-app.workers.dev/static/readme/dashboard-ledger-table.png)

---

## Power BI integration (`powerbi/`)

LedgerFlow pairs with Power BI Desktop by exporting a formula-safe `cleaned_ledger.csv` alongside Power Query (`M`) transformation logic (`powerbi/power_query.m`) and DAX KPI measures (`powerbi/dax_measures.md`) for trend analysis, category breakdowns, and anomaly reporting.

---

## How to Frame It on GitHub & Your Resume

LedgerFlow is built around real-world financial data workflows: taking messy raw spreadsheets, enforcing schema and type rules, keeping exact numbers, and turning clean tables into dashboards.

- **For Data Engineering roles:** Emphasize the ingestion pipeline, FastAPI + Pydantic validation, multi-format CSV/XLSX/JSON parsing, exact `Decimal` and `BigInt` math, and the quarantine log that handles dirty real-world spreadsheets without crashing the batch.
- **For Data Analytics roles:** Emphasize the clean relational schema, multi-currency unification (defaulting to INR revenue and expense trends), category and channel share breakdowns, anomaly flags, and the Power BI / DAX dashboarding layer.
- **For a short GitHub bio / About description:** `Sales and expense ledger with FastAPI + Pydantic validation, row-level quarantine logging, 153-currency conversion, zero-CDN 3D SVG charts, and Power BI / DAX exports.`
