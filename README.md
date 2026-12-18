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
    <img src="https://img.shields.io/badge/Cloudflare-Workers_%2B_D1-F38020?style=flat-square&logo=cloudflare&logoColor=white" alt="Cloudflare Workers and D1" />
    <img src="https://img.shields.io/badge/Encryption-AES--256--GCM-111827?style=flat-square" alt="AES-256-GCM" />
    <img src="https://img.shields.io/badge/Charts-Zero--CDN_3D_SVG-2563EB?style=flat-square" alt="Zero-CDN 3D SVG Charts" />
    <img src="https://img.shields.io/badge/Currencies-150+_ISO_4217-0F766E?style=flat-square" alt="150+ currencies" />
  </p>

  <p>
    <a href="https://ledgerflow.ledgerflow-app.workers.dev">Live Demo</a> ·
    <a href="#what-is-ledgerflow">Overview</a> ·
    <a href="#why-ledgerflow-stands-out">Why it is better</a> ·
    <a href="#key-features">Features</a> ·
    <a href="#architecture">Architecture</a> ·
    <a href="#how-we-made-it--what-we-used">How we made it</a> ·
    <a href="#problems-we-faced--how-we-solved-them">Problems &amp; solutions</a> ·
    <a href="#security-encryption--https">Security</a>
  </p>

</div>

---

## What is LedgerFlow

LedgerFlow is a full-stack, security-first sales and expense ledger designed for freelancers, founders, students, finance teams, and independent developers who are tired of wrestling with messy financial spreadsheets.

In real day-to-day work, transaction exports rarely arrive clean. One spreadsheet uses `DD/MM/YYYY` dates while another mixes in impossible calendar dates like `2026-02-30`. Some columns include banner titles above the table headers, currencies appear as inconsistent symbols (`₹`, `$`, `€`, `Rs.`), negative or blank values sneak into payment columns, and separate bank or SaaS statements overlap in different currencies. Dropping those files into a conventional spreadsheet silently corrupts formulas; uploading them to a typical bookkeeping app often locks you into subscriptions, trackers, and rigid rejection errors.

LedgerFlow solves the entire pipeline from raw file to executive insight in one clean, zero-clutter interface:

1. **Calm, zero-noise starting canvas:** New visitors land on an uncluttered obsidian snowfall upload screen with no fake placeholder entries, no heavy borders, and a single focused action to upload a ledger or add transactions manually.
2. **Strict validation with line-level quarantine:** Rather than crashing on the first malformed row or quietly inventing numbers, LedgerFlow screens every record, accepts valid transactions immediately, and isolates broken records inside a dedicated **Error Log** with the exact source filename, line number, and plain-English reason each row was held back.
3. **Global multi-currency unification:** Every transaction retains its original currency and amount. Whenever you switch the navbar symbol picker (across more than 150 ISO 4217 world currencies), the entire dashboard—revenue, expenses, net profit, margins, charts, category shares, and tables—converts dynamically into that single display currency using USD-pivoted rates with offline fallback.
4. **Exact financial mathematics:** Every total, running balance, month-over-month change, and profit margin is calculated with exact decimal arithmetic (`Decimal` rounded with `ROUND_HALF_UP`) on the Python backend and integer-cent `BigInt` arithmetic at the Cloudflare edge—never sloppy binary floating-point shortcuts.
5. **Interactive 3D data visualization without external CDNs:** Once data is loaded, the dashboard reveals gridded 3D prism bar-and-line charts whose sloped tops hug connecting trend lines, interactive 3D pie charts you can drag or scroll-spin in full 360°, and an evenly spaced full-width category breakdown—rendered entirely with local SVG math so strict privacy policies never break your charts.
6. **File-level control & Power BI handoff:** A dedicated **Files** history panel tracks when each file was uploaded and lets you temporarily pause, resume, or permanently delete any dataset without touching your other imports. When deeper BI modeling is needed, LedgerFlow outputs a formula-injection-safe `cleaned_ledger.csv` paired with ready-made Power Query (`M`) and DAX measures.

Everything runs under hardened transport and application security—forced HTTPS, HSTS, strict Content Security Policy, AI/crawler blocking, rate limiting, per-user isolation, and AES-256-GCM encryption at rest—with an always-on global edge deployment on Cloudflare Workers and D1 SQLite.

---

## Why LedgerFlow stands out

| Area | Spreadsheets (Excel / Sheets) | Typical SaaS bookkeeping tools | Ad-hoc Python notebooks | **LedgerFlow** |
| :--- | :--- | :--- | :--- | :--- |
| **Dirty upload handling** | Bad dates or negative rows quietly break formulas | Often rejects the entire upload | Fails mid-script unless custom parsers are written | Quarantines bad rows with exact line numbers and preserves every valid row |
| **Financial precision** | Floating-point quirks across mixed imports | Hidden behind closed logic | Prone to drift when using binary `float` | Exact decimal / integer-cent arithmetic across totals, deltas, and FX |
| **Multi-currency** | Manual lookup tables that go stale | Often gated behind paid tiers | Manual API wiring | 150+ ISO 4217 currencies converted into one live display currency |
| **Chart rendering & privacy** | Static unless heavily configured | Heavy JS bundles and third-party trackers | Static image plots | Local, offline-ready, interactive 3D SVG charts (drag & scroll to orbit) |
| **Ownership & security** | Local files only, no web auth | Vendor lock-in and recurring fees | No UI, no multi-user auth | Isolated per-user accounts, field-level encryption at rest, and edge deployment |
| **File history control** | Duplicated tabs and versions | Hard to pause one import temporarily | Manual folder juggling | Dedicated **Files** history panel to pause, resume, or delete individual imports |

---

## Key features

- **Clean empty start, instant reveal:** Opens to a dark snowfall upload hero with zero clutter. Uploading a ledger immediately reveals KPIs, 3D charts, category shares, and recent activity.
- **Line-accurate quarantine log:** Flags missing dates, impossible calendar dates (like `2026-02-30`), negative or non-numeric amounts, invalid currencies, and malformed rows without silently discarding good records.
- **Multi-format header intelligence:** Reads real-world CSV and multi-sheet `.xlsx` exports containing title banners, `DD/MM/YYYY` dates, synonym headers (`Memo`, `Item`, `Payment Method`, `Amount (₹)`), and currency prefixes (`₹`, `$`, `€`, `Rs.`).
- **Exact decimal sequence engine (`backend/pipeline.py`):** Applies running accumulation, pairwise step-delta anomaly checks, sliced pagination, and composable filters for accurate totals and margins.
- **Interactive 3D charts with zero CDNs (`frontend/charts.js`):**
  - **3D prism bar-and-line charts** (`Revenue, expenses & net profit` and `Cumulative profit growth`) on hairline grids, with bar tops sloped seamlessly along each trend line.
  - **Interactive 3D pie charts** (`Sales vs expenses pie` and `Channel breakdown pie`): drag in any direction to rotate 360°, tilt to inspect top faces and side walls, or click and scroll to spin with smooth damping.
  - **Full-width category grid** directly beneath the charts so every category sits evenly aligned with tabular numerals.
  - **3D scroll-reveal transitions** respecting `prefers-reduced-motion`.
- **150+ world currencies:** Switch the navbar symbol picker at any time; mixed-currency ledgers convert through USD-pivoted exchange rates with offline fallback.
- **Clean URL navigation:** Uses dash-prefixed routes (`/-home`, `/-upload`, `/-transactions`, `/-errors`, `/-powerbi`) with automatic rewriting from legacy hash links.
- **Multi-file history & pause toggles:** View when each file was uploaded, temporarily pause or resume any file, or permanently remove a file along with its linked rows.
- **Light & Dark themes + mobile drawer:** Defaults to obsidian dark mode with a crisp light mode switch and a responsive menu drawer tailored from compact mobile phones to wide desktops.
- **Power BI & CSV export:** Generates formula-injection-safe `cleaned_ledger.csv` paired with Power Query (`M`) and DAX measure definitions under `powerbi/`.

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

## How we made it & what we used

LedgerFlow was built incrementally layer by layer—starting from a reliable financial data engine, layering a privacy-first custom frontend on top, hardening every API surface, and finally extending the architecture to run globally on Cloudflare's serverless edge.

### 1. Financial core & ingestion engine (`Python 3.11+`, `FastAPI`, `Pydantic`, `pandas`, `openpyxl`)
- Built strict data validation models with `Pydantic` to verify dates, transaction types, category/channel text, currency codes, and numeric bounds before records ever enter analytics or storage.
- Wrote dedicated readers for CSV, JSON, and multi-sheet Excel (`.xlsx`) files with automatic header-row discovery, synonym matching, currency-prefix stripping, zip-bomb/encryption/path-traversal guards, and a `10,000`-row cap.
- Engineered the analytics pipeline with Python's standard library (`decimal.Decimal`, `itertools.accumulate`, `itertools.pairwise`, `itertools.islice`) to calculate running balances, month-over-month deltas, cumulative net profit, category shares, anomaly flags, and paginated views deterministically.

### 2. Multi-currency catalog & conversion (`backend/currencies.py`, `worker/currencies.mjs`)
- Curated a catalog of 153 ISO 4217 world currencies with codes, names, and display symbols.
- Designed USD-pivoted live exchange-rate fetching with cached offline fallback rates so switching display currencies stays instant even without external connectivity.

### 3. Persistent relational storage & security (`SQLite WAL`, `cryptography`, Web Crypto API)
- Modeled parameterized tables across `users`, `sessions`, `email_verifications`, `email_outbox`, `transactions`, `quarantine_logs`, `upload_files`, and `rate_limits`—eliminating raw SQL string interpolation.
- Added authenticated **AES-256-GCM** field-level encryption at rest (`enc:v1:<nonce>:<ciphertext>`) for sensitive text fields while staying backward-compatible with legacy plaintext rows.
- Implemented salted memory-hard password hashing (`scrypt` on Python, `PBKDF2-SHA-256` at `100,000` iterations on Cloudflare Workers), server-side hashed sessions (`HttpOnly`, `SameSite=Lax`, `Secure`), constant-time CSRF header checks, per-user IDOR isolation, PKCE OAuth 2.0 sign-in, and 6-box email verification.

### 4. Zero-framework UI & custom 3D chart engine (`HTML5`, `CSS3`, `JavaScript ES2022`)
- Chose vanilla HTML, CSS, and modern ES2022 JavaScript instead of a bloated SPA framework to keep load times fast, eliminate runtime dependency risk, and work smoothly under strict Content Security Policy rules.
- Designed a theme token system in CSS custom properties defaulting to obsidian dark mode with a crisp light mode toggle, borderless surface depth, snowfall canvas background, responsive navbar with mobile drawer, custom compact currency symbol selector, and `IntersectionObserver`-driven `.reveal-3d` scroll animations.
- Built `frontend/charts.js` from scratch using vector geometry and painter's-algorithm depth sorting to render gridded 3D prism bars, animated slope-matched trend lines, and interactive 3D pie charts supporting drag rotation and click-scroll spinning.

### 5. Always-on serverless edge backend (`Cloudflare Workers`, `D1 SQLite`, `Workers Static Assets`)
- Ported the core API surface, currency engine, ingestion validator, rate limiter, encryption layer, and session/auth logic into `worker/ledgerflow-worker.mjs` and `worker/currencies.mjs` so the live site stays online 24/7 globally with zero idle machine required.
- Bound static assets directly to the Worker (`run_worker_first`) so every page, asset, and dash-prefixed route receives forced HTTPS redirects, HSTS, strict CSP, COOP/CORP headers, and AI/scanner bot filtering before bytes leave the edge.
- Also authored a typed container proxy configuration (`cloudflare.config.ts`, `worker/index.ts`, `Dockerfile`) as an optional architecture for running the Python FastAPI engine (including `.xlsx` uploads) inside Cloudflare Containers.

### 6. Downstream analytics bridge (`Power Query M`, `DAX`)
- Added ready-to-reference Power Query (`M`) transformations and DAX KPI measures under `powerbi/` so exported ledgers transition straight into executive BI dashboards with zero formula rewriting.

### Summary of languages & technologies used

| Layer | Languages / Technologies | Role in LedgerFlow |
| :--- | :--- | :--- |
| **Frontend & UI** | HTML5, CSS3, JavaScript (ES2022), SVG, Canvas | Multi-view SPA, dash routing, themes, snowfall hero, modals, responsive mobile drawer |
| **Data Visualization** | Custom SVG 3D geometry & painter's algorithm | Zero-CDN 3D prism bar-line charts and drag/scroll-rotatable 3D pie charts |
| **Backend API** | Python 3.11+, FastAPI, Pydantic, Uvicorn | REST APIs, validation, ingestion, analytics, exports, OAuth, and SMTP verification |
| **Data & Math** | `decimal.Decimal`, `BigInt`, `pandas`, `openpyxl`, `itertools` | Exact currency math, Excel/CSV parsing, quarantine checks, sequence analytics |
| **Database** | SQL (SQLite WAL & Cloudflare D1) | Parameterized multi-tenant ledger, file history, sessions, and rate-limit storage |
| **Edge & Hosting** | Cloudflare Workers, Static Assets, TypeScript, Docker | 24/7 edge serving, HTTPS/HSTS, bot defense, and optional container deployment |
| **Security & Crypto** | `cryptography` (AES-256-GCM), Web Crypto API, `scrypt`, PBKDF2 | Field encryption, password hashing, CSPRNG tokens, CSRF, and safe headers |
| **BI & Testing** | Power Query (M), DAX, `pytest` | Power BI reporting bridge and automated pipeline/security test suites |

---

## Problems we faced & how we solved them

### 1. External chart libraries failing under strict CSP and offline browsers
- **Problem:** Loading third-party chart bundles from external CDNs collided with a strict `Content-Security-Policy` (`script-src 'self'`) and broke whenever browsers blocked external scripts or ran offline.
- **How we solved it:** Removed all external chart CDNs and wrote a dedicated, self-contained 3D SVG rendering engine (`frontend/charts.js`). Charts now render crisply at any zoom level, adapt automatically to Light and Dark themes, work offline, and pass strict CSP with zero exceptions.

### 2. Flat bar tops poking awkwardly above diagonal trend lines
- **Problem:** Standard rectangular bars sitting beneath a rising or falling line chart left sharp corners sticking above the connecting dot line, making charts look misaligned.
- **How we solved it:** Computed interpolated left and right top vertices (`computeSlopeCoords`) along the incoming and outgoing line slopes so every bar's upper edge sits completely flush with the trend line.

### 3. Binary floating-point drift in financial totals and FX math
- **Problem:** Adding decimal values with raw binary floats (such as `0.10 + 0.20`) and multiplying across live exchange rates produced tiny rounding inaccuracies that add up across thousands of entries.
- **How we solved it:** Replaced binary float math inside the Python pipeline with `decimal.Decimal` quantized using `ROUND_HALF_UP`, and used integer-cent `BigInt` math in the Cloudflare edge Worker so displayed totals and margins remain exact.

### 4. Messy real-world CSV and Excel spreadsheets
- **Problem:** Real user files contain extra summary tabs, title banners above headers, regional `DD/MM/YYYY` dates, synonym header names, and embedded currency symbols like `₹`, `$`, or `Rs.`.
- **How we solved it:** Built multi-sheet inspection, automatic header detection, flexible date parsing, synonym mapping, and unit-stripping amount parsers. Unrecoverable rows are never dropped silently—they are routed into the **Error Log** with exact line numbers and original values.

### 5. Multi-tenant transaction ID collisions
- **Problem:** When two different accounts uploaded files reusing the same transaction ID (`tx-001`), a single-column primary key caused conflicts and cross-account overwrites.
- **How we solved it:** Migrated `transactions` to a composite `(user_id, id)` primary key with an automatic migration routine that preserves existing `source_id` file-history links and strictly scopes every query by user.

### 6. Navbar clipping and mobile overflow across screen sizes
- **Problem:** Packing navigation links, currency selector, file history, theme toggle, and profile button into a single row caused the right-most `Sign in` button to clip on narrower screens.
- **How we solved it:** Compacted the currency picker to a narrow symbol dropdown, refined responsive breakpoints and horizontal padding, aligned every icon precisely, and introduced a collapsible mobile menu drawer supporting viewports from compact phones through wide desktop displays.

### 7. Edge runtime limits (PBKDF2 iteration caps & no raw TCP SMTP)
- **Problem:** Moving from Python to Cloudflare Workers introduced strict runtime constraints: Web Crypto API caps PBKDF2 at `100,000` iterations, and Workers cannot open raw TCP SMTP sockets for traditional mail servers.
- **How we solved it:** Tuned edge password hashing to Web Crypto's maximum supported `100,000`-iteration PBKDF2-SHA-256 with unique per-user salts, replaced sequential D1 inserts with atomic `batch()` statements to prevent partial uploads, kept `upload_files.valid_count` synchronized on deletes, and wired HTTPS email API support alongside OAuth PKCE.

### 8. Hash URLs (`#home`) vs clean path URLs (`/-home`)
- **Problem:** Browser hash URLs (`/#home`, `/#upload`) felt cluttered and never hit server-side routing cleanly on direct refreshes or OAuth redirects.
- **How we solved it:** Replaced hash navigation with dash-prefixed routes (`/-home`, `/-upload`, `/-transactions`, `/-errors`, `/-powerbi`), added `pushState`/`popstate` history management, wired SPA shell fallbacks in both FastAPI and the Cloudflare Worker (`404` on unknown paths), and kept automatic rewriting from legacy `/#...` links.

### 9. Subdomain TLS handshake propagation & privacy hygiene
- **Problem:** Switching the Cloudflare `workers.dev` subdomain to remove a personal name briefly caused TLS handshake failures while edge certificates provisioned, and keeping runtime secrets out of code and docs required careful discipline.
- **How we solved it:** Verified DNS/HTTP routing first while waiting for `TLSv1.3` wildcard certificate issuance on the new `ledgerflow-app.workers.dev` subdomain, preserved the existing Worker encryption secret across every redeploy, kept all sensitive files ignored by `.gitignore`, and kept public documentation strictly theoretical with zero exposed credentials.

---

## Security, encryption & HTTPS

| Layer | Design |
| :--- | :--- |
| **Password hashing** | Salted `scrypt` (`n=16384, r=8, p=1`) on Python and PBKDF2-SHA-256 (`100,000` iterations, Web Crypto) on the Cloudflare edge, with constant-time comparison, timing-safe dummy checks, and lockout protection |
| **Encryption at rest** | **AES-256-GCM** authenticated field encryption (`enc:v1:<nonce>:<ciphertext>`) for sensitive transaction descriptions and outbox payloads using a server-managed encryption secret stored outside source control |
| **Transport security** | Forced **HTTP → HTTPS `301` redirects** and `Strict-Transport-Security` (`max-age=63072000; includeSubDomains; preload`) |
| **Session & CSRF protection** | Server-side SHA-256-hashed sessions, `HttpOnly`, `SameSite=Lax`, `Secure` cookies over HTTPS, constant-time CSRF header verification, strict per-user IDOR isolation, and automatic expiry pruning |
| **Bot & scraper defense** | Restrictive `robots.txt` disallowing AI crawlers and API routes, `X-Robots-Tag: noindex, nofollow, noarchive` on APIs, `403` filtering for automated AI/scanner user-agents, bounded sliding-window rate limiting, and optional Turnstile verification |
| **Upload & output safety** | `5 MB` upload cap, `10,000`-row limit across tabular formats, `.xlsx` zip-bomb / encryption / path-traversal checks, magic-byte avatar validation (blocking SVG XSS), formula-injection escaping on CSV exports, and strict Content Security Policy |
| **Secret hygiene** | Private runtime configuration, local databases, keys, and runtime logs are excluded from version control via `.gitignore` |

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
│   └── security.py             # Password hashing, AES-256-GCM, CSRF, Turnstile & rate limits
├── frontend/
│   ├── assets/
│   │   └── ledgerflow-icon.png # Brand icon & favicon
│   ├── app.js                  # Routing, auth, file history, scroll reveal & FX UI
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
│   └── README.md               # Power BI integration notes
├── docs/images/
│   ├── ledgerflow-banner.jpg   # Repository header banner
│   ├── dashboard-overview.png
│   ├── dashboard-ledger-table.png
│   ├── powerbi-dashboard-dark.png
│   └── powerbi-dashboard-light.png
├── tests/
│   ├── test_pipeline.py        # Decimal math, ingestion, filter & export tests
│   └── test_security_and_db.py # Auth, encryption, HTTPS, bots, CSRF & IDOR tests
├── cloudflare.config.ts        # Edge container & observability configuration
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
- **Optional external integrations:** OAuth 2.0 web credentials for social sign-in, an HTTPS email or SMTP relay for account verification messages, and a bot-challenge secret for form verification — all supplied privately through managed runtime secrets

---

## Deployment architecture

**Live edge deployment:** [https://ledgerflow.ledgerflow-app.workers.dev](https://ledgerflow.ledgerflow-app.workers.dev)

- **Always-on edge hosting (Cloudflare Workers + D1):** Serves static frontend assets, API routes, D1 SQLite persistence, forced HTTPS redirects, security headers, rate limiting, and bot filtering globally 24/7 with no local machine required. Supports `.csv` and `.json` uploads natively at the edge.
- **Containerized full-stack option (Cloudflare Containers):** Runs the Python FastAPI backend inside a non-root container behind a lightweight edge proxy Worker, extending serverless hosting to `.xlsx` Excel uploads as well.
- **Custom domain mapping:** Once a domain is registered and managed on Cloudflare DNS, it attaches directly as a Worker Custom Domain with automatic edge SSL/TLS certificates and zero changes to application logic.
- **GitHub hosting role:** Static repository hosts like GitHub Pages cannot execute server-side APIs, databases, or private secrets. Source code and documentation live on GitHub, while the live application runs on the Cloudflare edge platform.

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

LedgerFlow pairs directly with Power BI Desktop by exporting a formula-safe `cleaned_ledger.csv` alongside pre-authored Power Query (`M`) transformation logic (`powerbi/power_query.m`) and DAX KPI measures (`powerbi/dax_measures.md`) for trend analysis, category breakdowns, and anomaly reporting.
