# Alethia — All-Cloudflare Production Re-Architecture & Execution Plan (`PROD_WORK.md`)

> **Owner:** Chorus Technology Limited (Lagos, Nigeria)  
> **Target Architecture:** All-Cloudflare Edge Stack (`Cloudflare Pages` + `Cloudflare Workers Paid` + `Hono` + `D1` + `R2` + `Durable Objects` + `KV`), orchestrated in a **Bun Workspaces** monorepo with **Plain HTML/CSS** landing page, **Vite + React 19** portal/kiosk app (retaining the existing UI during migration), and a vendor-agnostic **`ObservabilityService`** replacing `@sentry/nextjs`.  
> **Intended Audience:** Engineering agents picking up Phases 0–6 sequentially or in parallel. Every section is self-contained with exact schemas, file targets, security invariants, and verification commands.

---

## Table of Contents

1. [Executive Summary & Architectural Decision Record (All-Cloudflare Stack)](#1-executive-summary--architectural-decision-record-all-cloudflare-stack)
2. [Complete Baseline Codebase Audit Findings (What We Learned)](#2-complete-baseline-codebase-audit-findings-what-we-learned)
3. [Target Monorepo Architecture, Domains & Tech Stack](#3-target-monorepo-architecture-domains--tech-stack)
4. [Complete D1 Database Schema (Drizzle ORM), Indexes & Audit Immutability](#4-complete-d1-database-schema-drizzle-orm-indexes--audit-immutability)
5. [Zero-Redis Architecture: Durable Objects, KV & R2](#5-zero-redis-architecture-durable-objects-kv--r2)
6. [Vendor-Agnostic Observability Service (`ObservabilityService`)](#6-vendor-agnostic-observability-service-observabilityservice)
7. [Complete Hono API Route & Security Middleware Specification](#7-complete-hono-api-route--security-middleware-specification)
8. [Frontend Migration Plan (Retaining Existing UI Safely)](#8-frontend-migration-plan-retaining-existing-ui-safely)
9. [Step-by-Step Phased Execution Roadmap (Phases 0–6)](#9-step-by-step-phased-execution-roadmap-phases-06)
10. [Agent Rules, Security Gate & Definition of Done](#10-agent-rules-security-gate--definition-of-done)

---

## 1. Executive Summary & Architectural Decision Record (All-Cloudflare Stack)

### 1.1 Product Context
**Alethia** is Nigeria's recurring psychiatric fitness-for-duty certification platform for armed law-enforcement, intelligence, paramilitary, and private security personnel (**NPF**, **NSCDC**, **DSS**, **ALPSPN**, and clinical governance boards). It operates under:
- **Controlled JAMB-style CBT Centre Model:** Officers never take assessments on personal phones. They attend accredited physical Computer-Based Testing (CBT) centres under human proctoring on registered desktop workstations with webcams and USB headsets.
- **Human-Certified Verdicts Only:** Software scores risk flags, critical single-item triggers, and paired consistency to triage queues, **never** issues automated verdicts. Licensed human clinicians (**Psychiatrists** and **Clinical Psychologists**) review evidence and sign determinations.
- **Escalation, Not Sanction:** An *Unfit* or *Needs Review* determination initiates a confidential clinical referral pathway — never an automatic disciplinary action.
- **Strict Privacy Wall & NDPA 2023 Compliance:** Agencies see booking status, outcome pills, and `Fit` PDF certificates only — never raw answers, voice recordings, check-in photos, or clinical notes. All timestamps operate in **West Africa Time (`WAT`, UTC+1)**, and all copy uses **Nigerian/British English** (`centre`, `standardised`, `authorised`).

### 1.2 Architectural Verdict: Does All-Cloudflare (`Pages + Workers + D1 + R2 + DO + KV`, zero Postgres, zero Redis) Work?
**YES — it works cleanly and cuts pilot operating costs to ~$5/month flat**, with African edge PoPs (Lagos, Accra, Johannesburg), `$0` egress fees on R2 media/PDFs, and zero VPS or database server administration, **provided the following five engineering guardrails are strictly enforced**:

1. **Bun for Tooling vs. Cloudflare Workers (`workerd`) for Production Runtime**
   - Use **Bun** as the monorepo package manager (`bun install`, `bun.lock`), workspace task runner (`bun run ...`), and fast unit/integration test runner (`bun test`).
   - Deploy `apps/api` to **Cloudflare Workers (`workerd`)** via **Hono + Wrangler**.
   - **Rule:** Never import Bun-exclusive runtime APIs (`Bun.password`, `Bun.serve`, `Bun.sqlite`, `node:fs`) inside `apps/api/src/` runtime code. Use Web Standards APIs + `node:crypto` via `nodejs_compat`.

2. **Password Hashing & Mandatory Workers Paid Plan (`$5/month`)**
   - Per `.agents/AGENTS.md`, passwords **must** use `scrypt`, `bcrypt`, or `Argon2` (never plain SHA-256, SHA-1, or MD5).
   - Enable `compatibility_flags = ["nodejs_compat"]` (`compatibility_date >= "2025-02-01"`) in `wrangler.toml` so `apps/api` can call asynchronous `node:crypto.scrypt`, `crypto.timingSafeEqual`, and `crypto.randomBytes`.
   - **CPU Budget Constraint:** Async `scrypt` (`N = 16384, r = 8, p = 1`) consumes ~30–60 ms of CPU time per verification. Cloudflare Workers **Free** tier caps CPU time at **10 ms** (which will fail login requests). The **Cloudflare Workers Paid plan ($5/mo, up to 30 seconds CPU per HTTP invocation)** is mandatory.

3. **D1 (SQLite) Replaces PostgreSQL — Compensating for Missing Postgres Features**
   - Alethia's relational workload uses standard foreign keys, unique constraints, composite indexes, and ACID batch writes (`db.batch()`). It does **not** use Postgres-specific extensions (`PostGIS`, `pgvector`, `pg_cron`, custom PL/pgSQL).
   - Two Postgres governance features missing in D1/SQLite are compensated explicitly:
     - **No Postgres Row-Level Security (RLS):** Enforce a **mandatory Repository-Layer `TenantContext`** (`{ userId, role, agencyId, centerId, clinicianType }`) passed into every repository method by Hono auth middleware, backed by automated cross-tenant IDOR integration tests on every route.
     - **No `REVOKE UPDATE, DELETE`:** Enforce an **append-only `audit_logs` table** using SQLite `BEFORE UPDATE` and `BEFORE DELETE` triggers executing `RAISE(ABORT, 'audit_logs is append-only')`, reinforced by a SHA-256 hash chain (`prev_hash` → `entry_hash`) and daily R2 archive snapshots.

4. **Replacing Redis Correctly: Durable Objects (Strong Consistency) vs. KV (Eventually Consistent)**
   - **NEVER use Cloudflare KV for rate limiting, lockouts, PIN locking, or active session revocation.** KV is eventually consistent globally (up to ~60 seconds propagation lag), which lets attackers bypass lockouts across PoPs or replay revoked sessions.
   - Use **Cloudflare Durable Objects (`RateLimiterDO`)** for strongly consistent, atomic sliding-window IP & account rate limiting, workstation PIN lockouts, staff-exit lockouts, and `/api/verify/:certId` throttling.
   - Use **Cloudflare KV (`HEARTBEATS`)** with `expirationTtl: 120` solely for ephemeral workstation online/step heartbeats (`lastSeenAt`) — eliminating all D1 write contention during 15-second kiosk polling.
   - Store **SHA-256 hashed staff sessions in D1** (indexed on `token_hash` primary key) for immediate, strongly consistent logout and server-side proctor session revocation.

5. **Cloudflare R2 Native Worker Binding (`env.STORAGE`)**
   - Cloudflare Workers accepts up to **100 MB** request bodies on Paid plans (removing Vercel's 4.5 MB limit that broke 5 MB photos and 10 MB voice uploads).
   - Upload photos and voice recordings through the authenticated Worker endpoint directly into R2 **only after** verifying assessment state and inspecting **file magic bytes** (`FF D8 FF` JPEG, `1A 45 DF A3` WebM, `ftyp` MP4/M4A) in memory, renaming to UUID keys (`photos/<uuid>.jpg`, `voice/<uuid>.<ext>`, `certificates/<uuid>.pdf`).
   - Stream downloads from R2 with HTTP `Range` support (`206 Partial Content`) for smooth audio scrubbing, `Cache-Control: private, no-store`, `X-Content-Type-Options: nosniff`, `Content-Security-Policy: default-src 'none'; sandbox`, and `Content-Disposition`.

### 1.3 Cost Breakdown (Pilot vs. Growth)

| Layer | Cloudflare / Tooling Choice | Pilot Cost (~500 officers/mo) | Growth Cost (~10,000 officers/mo) |
| :--- | :--- | :--- | :--- |
| **Landing Page** (`alethia.ng`) | Cloudflare Pages (Plain HTML + CSS) | **$0 / mo** (unlimited bandwidth) | **$0 / mo** |
| **Dashboard & Kiosk** (`app.alethia.ng`) | Cloudflare Pages (Vite + React 19) | **$0 / mo** (unlimited bandwidth) | **$0 / mo** |
| **Backend API** (`app.alethia.ng/api/*`) | Cloudflare Workers Paid (Hono) | **$5 / mo** (includes 10M reqs, 30s CPU) | **$5–$15 / mo** |
| **Relational DB** | Cloudflare D1 (SQLite) | **Included in $5** (25B reads, 50M writes, 5 GB) | **Included–$5 / mo** |
| **Media & PDFs** | Cloudflare R2 ($0 egress!) | **$0 / mo** (10 GB free, $0 egress) | **$2–$10 / mo** |
| **Rate Limits & Lockouts** | Cloudflare Durable Objects | **Included in $5** (1M reqs, 400K GB-s) | **Included–$5 / mo** |
| **Workstation Heartbeats** | Cloudflare KV | **Included in $5** (10M reads, 1M writes) | **Included / mo** |
| **Observability** | Custom `ObservabilityService` → D1/Logs | **$0 / mo** | **$0 / mo** (or plug in PostHog/Sentry later) |
| **Transactional Email** | Resend / Brevo (adapter) | **$0 / mo** (free tier) | **$0–$20 / mo** |
| **TOTAL** | | **~$5 / month** | **~$7 – $55 / month** |

---

## 2. Complete Baseline Codebase Audit Findings (What We Learned)

Before modifying or porting code, every agent must understand what exists in the current Next.js codebase (`src/`, `data/`, `scripts/`, `docs/`, `public/`, `v2/`, `security/`) and every flaw discovered during our audit so none are carried forward.

### 2.1 Current Repository State
- **Current Stack:** Next.js `16.2.10`, React `19.2.4`, Tailwind CSS v4, `@sentry/nextjs` `11.21.0`, 48 files / 5,116 LOC in `src/`.
- **History Context:** Git log (`fa7e152` → `28af363` → `82cbf1b` → `4b7f5cd`) shows the repo migrated from Prisma to Supabase, then stripped Supabase into a demo-grade single-JSON-blob store (`src/lib/data/store.ts`) backed by `data/db.json` locally or one Upstash Redis string (`alethia:db` + `alethia:ver` Lua CAS + base64 `alethia:file:*`).
- **Missing Roles vs. `v2/`:** `v2/` contains 9 HTML prototypes showing future enterprise portals (`ClinicalLeadPortal.dc.html`, `SystemAdminPortal.dc.html`, Officer Personal Portal + 14-day Appeals in `OfficerStation.dc.html`). Live `src/app/` currently implements `agency`, `proctor`, `psychiatrist`, `/officer-station`, `/auth`, and `/verify`.

### 2.2 Critical & High Security Vulnerabilities (Must Eliminate During Migration)
| ID | Finding & Current Location | Risk / Impact | Target Fix in Migration |
| :--- | :--- | :--- | :--- |
| **C1** | **Auto-seeding hardcoded demo passwords in prod** (`src/lib/data/store.ts:117-123`, `scripts/build-seed.ts:88-90`: `TestAgency#2026`, `TestProctor#2026`, `TestPsych#2026`) | Fresh production deploy auto-creates 3 full-privilege accounts with Git-committed passwords | Seed script strictly CLI/dev-only; fail closed if `ENVIRONMENT === "production"`; never seed in runtime request path |
| **C2** | **Hardcoded global exit code `"000000"`** (`src/app/api/station/[action]/route.ts:13`) | Any officer or caller can escape kiosk mode and detach active test | Per-centre rotating `scrypt`-hashed `staff_exit_code_hash` configured in `centers` table / Admin |
| **C3** | **16-bit certificate IDs + unthrottled `/verify`** (`src/lib/documents.ts:57-59`, `src/app/api/psychiatrist/[id]/route.ts:96,120`, `src/app/api/verify/[certId]/route.ts`) | Only 65,536 IDs/yr (`randomBytes(2)`); 50% collision at ~300 certs/yr silently overwrites PDFs; mass PII enumeration | 64-bit random IDs (`ALT-YYYY-XXXXXXXX` via `randomBytes(4)` base32/hex + uniqueness retry loop) + `RateLimiterDO` per-IP throttle on `/api/verify` |
| **H1** | **Plaintext session tokens at rest** (`src/lib/auth.ts:18-42`) | DB snapshot/dump leaks every active staff bearer token | Store `sha256(token)` in D1 `sessions.token_hash` PK |
| **H2** | **Proctor session not revoked server-side on station registration** (`src/app/api/proctor/register-station/route.ts`, `src/app/proctor/page.tsx:114-124`) | Relies on 1.5s client `setTimeout` `.catch(() => {})`; failure leaves 12h proctor cookie live on officer PC | Delete proctor session in D1 and clear `alethia_session` cookie (`Max-Age=0`) server-side inside `POST /api/proctor/register-station` |
| **H3** | **Email-only login lockout (no IP limit)** (`src/lib/limits.ts:12`, `src/app/api/auth/login/route.ts:18-27`) | Targeted lockout DoS against known staff emails + password spraying across accounts | Dual sliding-window in `RateLimiterDO`: per-IP limit + per-email lockout |
| **H4** | **Upload/download flaws** (`src/app/api/station/[action]/route.ts:42-49,131-185`, `src/app/api/files/[...path]/route.ts`) | Client MIME-only check (no magic bytes); `photo` overwritable while `in_progress`; `voice` writes before status check; inline files served without CSP/`Content-Disposition`; `SAFE` regex allows `photos/..` | Server-side magic-byte inspection (`FF D8 FF`, `1A 45 DF A3`, `ftyp`); lock `photo` to `checked_in && !photo_key`; check `in_progress` before R2 write; UUID keys; strict CSP sandbox header on `/api/files` |
| **H5** | **Middleware bypass & gaps** (`src/proxy.ts:43-90`) | `Purpose: prefetch` bypasses CSP & portal redirects; `/api/*` skipped global auth middleware | Hono global middleware runs before **every** `/api/*` handler (default-deny except explicit public allowlist); Pages `_headers` applies CSP universally |
| **H6** | **Unrestricted cross-agency clinician access + zero read audit logs** (`src/app/api/psychiatrist/*`, `src/app/api/files/*`) | Any clinician can silently scrape all agencies' photos/audio/answers | Case-assignment / clinician scoping option + mandatory `audit_logs` entry on every clinical dossier read and file download |
| **M1–M8** | **CSRF, PINs, Heartbeats, Sync Scrypt, Error Gaps** | No `Origin`/`Sec-Fetch-Site` check; non-expiring plaintext PINs broadcast every 5s; 180-day unrevocable station cookie; blocking `scryptSync`; shared `"unregistered"` bucket; global service number `409` leak; CAS contention on 20s heartbeats; non-atomic PDF save; unpinned `^` deps; missing `.env.example`; stale `security/` reports (2026-08-11) | CSRF middleware; 30-min expiring hashed PINs shown once + regenerate API; station revoke API; async `scrypt`; IP-keyed unregistered exit limit; per-agency `(agency_id, service_number)` uniqueness; KV heartbeats; deterministic PDF fallback/atomic cleanup; exact pinned versions; fresh security audit |

### 2.3 Dead Assets, Dead Code & Clinical/UX Defects Found
- **Massive Asset Bloat (`116.16 MB`):** `public/assets/sjt/` has **113 unused images (116.11 MB)** tracked in Git; `public/` starter SVGs + `logo.jpg` are unused (only `ALETHIA.png` 6.5 KB is used); `v2/` holds 10 unused files (352 KB). **Purge all of these from the active repo.** (If SJT scenarios are added in a later phase, store WebP/AVIF assets in R2, never in Git.)
- **Dead Code:** `src/lib/clinical/questionModules.ts` (866 LOC, zero imports — *harvest* its clinically-approved 5-language `BASELINE_SLOTS` and `FIELD`/`DESK` tracks before deleting the file!), `src/lib/siteUrl.ts` (17 LOC), legacy types in `src/lib/assessment.ts:1-78`, empty `docs/assessment-rubric.json`, unused `tailwindcss-animate`, malformed CSS token `--color-alethia-[#F8F9FA]: #F8F9FA;` (`src/app/globals.css:13`).
- **Clinical & Data Logic Bugs:**
  - `evaluateAssessment()` (`src/lib/assessment.ts:340-476`) computes `URGENT` / `ELEVATED` / `ROUTINE` tiers and critical triggers (`Q10`, `Q13`, `Q20`), but `GET /api/psychiatrist` & `[id]` discard them.
  - Answer scoring matches by exact question text string (`assessment.ts:348,395`) instead of `questionId` — any wording edit breaks scoring and consistency pairing.
  - `needs_review` is a dead-end (`src/app/api/psychiatrist/[id]/route.ts:91` rejects `a.status !== "submitted"`).
  - `data/seed.json` defines `Yaba CBT Centre` (`center-2`) with **zero proctors and zero workstations** (`scripts/build-seed.ts:89-101`).
  - `formatDate()` (`assessment.ts:83-108`) uses runtime local timezone (UTC) instead of WAT (`UTC+1`), causing date drift vs. `formatDateTimeWAT()`.
  - `certificatePdf()` (`documents.ts:5-55`) strips non-ASCII Nigerian diacritics, lacks QR codes and full verification URLs.
- **Observability Blind Spots:** `handle()` (`src/lib/api.ts:7-16`) caught all API 500s without reporting to Sentry, and `next.config.ts` never used `withSentryConfig`. We are removing `@sentry/nextjs` completely and fixing this via our custom `ObservabilityService`.
- **Frontend / UX / Accessibility Bugs (To Fix While Keeping Current UI):**
  - Silent post-load polling/network errors in `agency`, `proctor`, `psychiatrist`, and `officer-station` (`!data` guard hides all errors after initial load).
  - Memory leaks: `VoicePlayer` anonymous `"error"` listener never removed & state not reset on `src` change (`src/components/ui.tsx:245-251`); `URL.createObjectURL(blob)` never revoked in `VoiceStep` (`src/app/officer-station/page.tsx:494`); `useData` lacks `AbortController`.
  - No confirmation modal before `Register this computer` in `proctor/page.tsx:114-124`.
  - Invisible red-on-red (`1.00:1`) error text inside Proctor alert banner (`proctor/page.tsx:29-40` + `ui.tsx:106`).
  - WCAG contrast failures: `#c9cdca` borders on `#ffffff` (`1.61:1` → `#767d78`), `#6a716c` on `#0d1210` (`3.77:1` → `#9aa29d`), `#6a716c` on `#eef0ef` (`4.38:1` → `#5c635e`); missing `focus-visible` outlines (`Navbar.tsx:73`); missing portal `<h1>` and `<form>` wrappers.
  - Agency portal fetches `data.agency` and `r.serviceNumber` but displays neither; 900 ms forced tab switch disrupts batch scheduling.
  - Officer station hard-locks `audio/webm` (breaking Safari/iPad), auto-advances on click without `Next →`, lacks live mic level meter and photo preview/retake, lacks upfront "No timer" & confidentiality reassurance, and Q18 is double-barreled.
  - Tautological copy in `SafeguardsSection.tsx:15-16` and US/UK spelling drift (`center` vs `centre`).

---

## 3. Target Monorepo Architecture, Domains & Tech Stack

### 3.1 Domain & Routing Topology (Same-Origin First-Party Cookies)
To eliminate cross-origin cookie headaches (`SameSite=None`), CORS preflight latency on slow CBT networks, and CSP complexity:
- **`https://alethia.ng`** → `apps/landing` on **Cloudflare Pages** (Pure HTML5 + CSS3).
- **`https://app.alethia.ng`** → `apps/web` on **Cloudflare Pages** (Vite + React 19 SPA).
- **`https://app.alethia.ng/api/*`** → `apps/api` (**Cloudflare Worker** mounted via Cloudflare Worker Route on `app.alethia.ng/api/*`!).
  - *Why mount the Worker on `/api/*` under `app.alethia.ng`?* All session cookies (`alethia_session`) and workstation cookies (`alethia_station`) stay strictly **first-party** (`SameSite=Lax` / `SameSite=Strict`, `Secure`, `HttpOnly`), CORS is restricted exclusively to `https://app.alethia.ng` (and `http://localhost:5173` in local dev), and CSP `connect-src 'self'` works natively.

### 3.2 Monorepo Directory Structure (Bun Workspaces)
```text
alethia/
├── package.json                       # Bun workspaces root (pinned versions, no ^ or ~)
├── bun.lock                           # Committed lockfile
├── .env.example                       # Public/build placeholder env vars
├── .gitignore                         # Excludes .env*, .dev.vars, .wrangler/, dist/, node_modules/
├── .github/workflows/ci.yml           # typecheck, lint, bun test, build, gitleaks
├── apps/
│   ├── landing/                       # Plain HTML5 + CSS3 -> Cloudflare Pages (alethia.ng)
│   │   ├── index.html
│   │   ├── _headers                   # Strict CSP, HSTS, X-Frame-Options, X-Content-Type-Options
│   │   ├── styles/
│   │   │   ├── tokens.css
│   │   │   └── main.css
│   │   ├── scripts/
│   │   │   └── nav.js                 # <500 B mobile menu toggle + accessible aria-expanded
│   │   └── assets/
│   │       ├── ALETHIA.png
│   │       └── fonts/                 # Self-hosted Space Grotesk & Inter WOFF2
│   ├── web/                           # Vite 6 + React 19 + TS -> Cloudflare Pages (app.alethia.ng)
│   │   ├── package.json
│   │   ├── index.html
│   │   ├── public/_headers            # Route-aware CSP + Permissions-Policy (/officer-station camera+mic)
│   │   ├── public/_redirects          # SPA fallback /* /index.html 200
│   │   └── src/
│   │       ├── main.tsx
│   │       ├── App.tsx                # React Router v7 routes
│   │       ├── index.css              # Fixed tokens + Tailwind v4
│   │       ├── services/
│   │       │   ├── http.ts            # Typed fetch wrapper (401 redirect, structured ApiError)
│   │       │   ├── observability.ts   # Frontend ObservabilityService client + ErrorBoundary
│   │       │   └── offlineQueue.ts    # IndexedDB draft buffering for officer kiosk
│   │       ├── stores/
│   │       │   ├── authStore.ts       # Minimal Zustand session state
│   │       │   └── stationStore.ts    # Minimal Zustand unlockToken + kiosk draft state
│   │       ├── components/
│   │       │   ├── PortalShell.tsx    # Shared header, role nav, persistent offline/error banner
│   │       │   ├── VoicePlayer.tsx    # Fixed cleanup + state reset on src change + speed toggle
│   │       │   ├── ConfirmModal.tsx   # Accessible focus-trapped dialog (station register, clinical sign)
│   │       │   └── primitives.tsx     # Card, Pill, Field, ActionButton, LoadState, Empty
│   │       └── features/
│   │           ├── auth/              # Login, MFA challenge, Password reset
│   │           ├── agency/            # Overview, Officers, Schedule, Results
│   │           ├── proctor/           # Alerts, Today check-in + PIN modal, Stations, Live monitor
│   │           ├── station/           # PinStep, IdentityPhotoStep, ConsentStep, QuestionStep, VoiceStep, DoneStep, StaffExitModal
│   │           ├── clinical/          # Unified Psychiatrist & Psychologist queue, dossier, sign-off
│   │           └── verify/            # Public QR/code certificate lookup
│   └── api/                           # Cloudflare Workers + Hono + Drizzle D1 + R2 + DO + KV
│       ├── package.json
│       ├── wrangler.toml              # D1, R2, KV, DO bindings, nodejs_compat, cron triggers
│       ├── .dev.vars.example          # Local Worker secrets template
│       ├── drizzle.config.ts
│       ├── migrations/                # SQL migrations including audit_logs immutability triggers
│       └── src/
│           ├── index.ts               # Worker fetch() + scheduled() entrypoints
│           ├── env.ts                 # Typed Cloudflare Bindings & Secrets
│           ├── middleware/            # requestId, headers, cors, csrf, observability, auth, rateLimit
│           ├── durable-objects/
│           │   └── RateLimiterDO.ts   # Strongly consistent IP, email, PIN & staff-exit limiters
│           ├── repositories/          # D1 repositories enforcing mandatory TenantContext
│           ├── services/              # Auth, Mfa, Storage (R2), Pdf (pdf-lib+QR+Ed25519), Email, Crypto, Seed
│           └── features/              # health, auth, agency, proctor, station, clinical, files, verify, telemetry, admin
└── packages/
    └── shared/                        # Zero-DOM shared package (imported by both web & api)
        ├── package.json
        └── src/
            ├── schemas/               # Zod request/response DTOs for every endpoint
            ├── clinical/              # ID-keyed scoring engine, critical triggers, 5-language question bank
            ├── time/                  # WAT (UTC+1) deterministic formatting helpers
            └── observability/         # ObservabilityService facade, ClinicalPiiScrubber, adapter interfaces
```

### 3.3 Exact `apps/api/wrangler.toml` Specification
```toml
name = "alethia-api"
main = "src/index.ts"
compatibility_date = "2025-02-01"
compatibility_flags = ["nodejs_compat"]

[vars]
ENVIRONMENT = "development"
ALLOWED_ORIGINS = "http://localhost:5173"
PUBLIC_APP_URL = "http://localhost:5173"
OBS_ERROR_DRIVER = "self"
OBS_ANALYTICS_DRIVER = "self"

[[d1_databases]]
binding = "DB"
database_name = "alethia-db-dev"
database_id = "00000000-0000-0000-0000-000000000000"
migrations_dir = "migrations"

[[r2_buckets]]
binding = "STORAGE"
bucket_name = "alethia-media-dev"

[[kv_namespaces]]
binding = "HEARTBEATS"
id = "00000000000000000000000000000000"

[[durable_objects.bindings]]
name = "RATE_LIMITER"
class_name = "RateLimiterDO"

[[migrations]]
tag = "v1"
new_sqlite_classes = ["RateLimiterDO"]

[triggers]
crons = ["0 2 * * *"] # 02:00 UTC (03:00 WAT) daily cleanup & audit archive

[env.production]
name = "alethia-api-prod"
route = { pattern = "app.alethia.ng/api/*", zone_name = "alethia.ng" }

[env.production.vars]
ENVIRONMENT = "production"
ALLOWED_ORIGINS = "https://app.alethia.ng"
PUBLIC_APP_URL = "https://app.alethia.ng"
OBS_ERROR_DRIVER = "self"
OBS_ANALYTICS_DRIVER = "self"
# Production D1 database_id, R2 bucket_name, and KV id configured per Cloudflare account.
# Secrets set via `wrangler secret put`:
# - CERT_SIGNING_PRIVATE_KEY (Ed25519 PKCS8 base64 for PDF certificate signatures)
# - MFA_ENCRYPTION_KEY (32-byte AES-GCM key for encrypting users.mfa_secret_enc)
# - IP_HASH_PEPPER (32-byte HMAC secret for privacy-preserving IP hashing in audit/sessions)
# - EMAIL_API_KEY (Resend or Brevo API key, optional during initial pilot)
```

### 3.4 Exact Dependency Manifest (Pin Exact Versions — Zero `^` or `~`)
- `packages/shared`: `zod`
- `apps/api`: `hono`, `@hono/zod-validator`, `drizzle-orm`, `pdf-lib`, `qrcode`, `otpauth` (devDeps: `drizzle-kit`, `wrangler`, `@cloudflare/workers-types`, `typescript`)
- `apps/web`: `react`, `react-dom`, `react-router`, `@tanstack/react-query`, `zustand`, `react-hook-form`, `@hookform/resolvers`, `idb-keyval`, `zod` (devDeps: `vite`, `@vitejs/plugin-react`, `tailwindcss`, `@tailwindcss/vite`, `typescript`, `@playwright/test`, `eslint`)

---

## 4. Complete D1 Database Schema (Drizzle ORM), Indexes & Audit Immutability

### 4.1 Pragmas & Core Rules
- Enable `PRAGMA foreign_keys = ON;` on D1 queries/migrations.
- Store all timestamps as UTC ISO-8601 strings (`YYYY-MM-DDTHH:MM:SS.sssZ`), formatted exclusively to **WAT (UTC+1)** via `packages/shared/src/time` on display and PDF generation.
- Every primary key uses UUIDv4 (`crypto.randomUUID()`), except integer catalog tables (`questions`, `voice_prompts`) and auto-incremented `audit_logs.seq`.

### 4.2 Complete Table Definitions (`apps/api/src/db/schema.ts`)

1. **`agencies`**
   - `id` TEXT PK
   - `name` TEXT NOT NULL
   - `code` TEXT NOT NULL UNIQUE (e.g., `NPF-LAG`, `NSCDC-FCT`)
   - `created_at` TEXT NOT NULL

2. **`centers`**
   - `id` TEXT PK
   - `name` TEXT NOT NULL
   - `address` TEXT NOT NULL
   - `state` TEXT NOT NULL
   - `staff_exit_code_hash` TEXT NOT NULL (**replaces hardcoded `"000000"`**; per-centre `scrypt` hash)
   - `is_active` INTEGER NOT NULL DEFAULT 1
   - `created_at` TEXT NOT NULL

3. **`users`** *(Covers Agency Admins, Proctors, Clinicians [Psychiatrists & Psychologists], and System Admins)*
   - `id` TEXT PK
   - `email` TEXT NOT NULL UNIQUE
   - `password_hash` TEXT NOT NULL (`scrypt$N$r$p$saltHex$hashHex`)
   - `role` TEXT NOT NULL CHECK (`role IN ('agency', 'proctor', 'clinician', 'admin')`)
   - `clinician_type` TEXT NULL CHECK (`clinician_type IS NULL OR clinician_type IN ('psychiatrist', 'psychologist')`)
   - `name` TEXT NOT NULL
   - `agency_id` TEXT NULL REFERENCES `agencies(id)` ON DELETE RESTRICT
   - `center_id` TEXT NULL REFERENCES `centers(id)` ON DELETE RESTRICT
   - `license_number` TEXT NULL (e.g., `MDCN/R/45120` or `NACCP/...`)
   - `licensing_body` TEXT NULL (e.g., `MDCN`, `NACCP`)
   - `mfa_secret_enc` TEXT NULL (AES-256-GCM encrypted TOTP secret using `env.MFA_ENCRYPTION_KEY`)
   - `mfa_enabled` INTEGER NOT NULL DEFAULT 0
   - `is_active` INTEGER NOT NULL DEFAULT 1
   - `created_at` TEXT NOT NULL
   - `updated_at` TEXT NOT NULL
   - *Indexes:* `idx_users_role`, `idx_users_agency`, `idx_users_center`

4. **`sessions`** *(Strong consistency in D1 — no KV lag)*
   - `token_hash` TEXT PK (`sha256` hex of 32-byte random cookie token)
   - `user_id` TEXT NOT NULL REFERENCES `users(id)` ON DELETE CASCADE
   - `mfa_verified` INTEGER NOT NULL DEFAULT 0
   - `ip_hash` TEXT NOT NULL
   - `user_agent` TEXT NOT NULL
   - `last_active_at` TEXT NOT NULL (enforces 60-min idle timeout for clinical/proctor roles)
   - `expires_at` TEXT NOT NULL (12h absolute cap)
   - `created_at` TEXT NOT NULL
   - *Indexes:* `idx_sessions_user (user_id)`, `idx_sessions_expires (expires_at)`

5. **`password_reset_tokens`**
   - `token_hash` TEXT PK (`sha256` hex)
   - `user_id` TEXT NOT NULL REFERENCES `users(id)` ON DELETE CASCADE
   - `expires_at` TEXT NOT NULL
   - `used_at` TEXT NULL
   - `created_at` TEXT NOT NULL

6. **`officers`**
   - `id` TEXT PK
   - `agency_id` TEXT NOT NULL REFERENCES `agencies(id)` ON DELETE RESTRICT
   - `full_name` TEXT NOT NULL
   - `service_number` TEXT NOT NULL
   - `rank` TEXT NOT NULL
   - `assignment_track` TEXT NOT NULL DEFAULT 'field' CHECK (`assignment_track IN ('field', 'desk')`)
   - `firearm_authorized` INTEGER NOT NULL DEFAULT 1
   - `created_at` TEXT NOT NULL
   - `updated_at` TEXT NOT NULL
   - *Constraints & Indexes:* **UNIQUE (`agency_id`, `service_number`)** — fixes cross-agency service-number enumeration (`M6`); `idx_officers_agency_name (agency_id, full_name)`

7. **`workstations`**
   - `id` TEXT PK
   - `center_id` TEXT NOT NULL REFERENCES `centers(id)` ON DELETE RESTRICT
   - `label` TEXT NOT NULL
   - `registration_token_hash` TEXT NULL UNIQUE
   - `registered_by_user_id` TEXT NULL REFERENCES `users(id)`
   - `registered_at` TEXT NULL
   - `revoked_at` TEXT NULL
   - `created_at` TEXT NOT NULL
   - *Constraints & Indexes:* UNIQUE (`center_id`, `label`)

8. **`consent_versions`** *(NDPA 2023 versioned consent proof)*
   - `version` TEXT PK (e.g., `2026-12-v1`)
   - `body_text` TEXT NOT NULL
   - `effective_from` TEXT NOT NULL

9. **`assessments`**
   - `id` TEXT PK
   - `officer_id` TEXT NOT NULL REFERENCES `officers(id)` ON DELETE RESTRICT
   - `center_id` TEXT NOT NULL REFERENCES `centers(id)` ON DELETE RESTRICT
   - `workstation_id` TEXT NULL REFERENCES `workstations(id)`
   - `assigned_clinician_id` TEXT NULL REFERENCES `users(id)`
   - `assessment_type` TEXT NOT NULL DEFAULT 'initial' CHECK (`assessment_type IN ('initial', 'renewal', 'post_incident')`)
   - `language` TEXT NOT NULL DEFAULT 'en' CHECK (`language IN ('en', 'pcm', 'yo', 'ha', 'ig')`)
   - `scheduled_for` TEXT NOT NULL
   - `status` TEXT NOT NULL CHECK (`status IN ('scheduled', 'checked_in', 'in_progress', 'submitted', 'reviewed')`)
   - `pin_hash` TEXT NULL (`sha256` of 6-digit PIN — replaces plaintext PIN)
   - `pin_expires_at` TEXT NULL (30-min expiry from check-in)
   - `checked_in_at` TEXT NULL
   - `consent_version` TEXT NULL REFERENCES `consent_versions(version)`
   - `consented_at` TEXT NULL
   - `started_at` TEXT NULL
   - `submitted_at` TEXT NULL
   - `photo_key` TEXT NULL (UUID R2 key)
   - `unlock_hash` TEXT NULL (`sha256` of station unlock token)
   - `alert_text` TEXT NULL
   - `alert_resolved_by` TEXT NULL REFERENCES `users(id)`
   - `alert_resolved_notes` TEXT NULL
   - `created_at` TEXT NOT NULL
   - *Indexes:*
     - `idx_assessments_officer_status (officer_id, status)`
     - `idx_assessments_center_sched (center_id, status, scheduled_for)`
     - `idx_assessments_status_sub (status, submitted_at)`
     - `idx_assessments_clinician (assigned_clinician_id, status)`

10. **`questions`** *(Harvested from `questionModules.ts` clean bank + current 20 items)*
    - `id` INTEGER PK
    - `slot_code` TEXT NOT NULL UNIQUE
    - `domain` TEXT NOT NULL
    - `direction` TEXT NOT NULL CHECK (`direction IN ('positive', 'negative')`)
    - `is_critical` INTEGER NOT NULL DEFAULT 0
    - `critical_answer` TEXT NULL CHECK (`critical_answer IS NULL OR critical_answer IN ('Yes', 'Sometimes', 'No')`)
    - `pair_group` TEXT NULL (explicit consistency pair ID — **replaces fragile string-matching!**)
    - `translations_json` TEXT NOT NULL (`{ en, pcm, yo, ha, ig }`)
    - `active` INTEGER NOT NULL DEFAULT 1

11. **`answers`**
    - `id` TEXT PK
    - `assessment_id` TEXT NOT NULL REFERENCES `assessments(id)` ON DELETE CASCADE
    - `question_id` INTEGER NOT NULL REFERENCES `questions(id)`
    - `answer` TEXT NOT NULL CHECK (`answer IN ('Yes', 'Sometimes', 'No')`)
    - `updated_at` TEXT NOT NULL
    - *Constraints:* UNIQUE (`assessment_id`, `question_id`)

12. **`voice_prompts`**
    - `id` INTEGER PK
    - `translations_json` TEXT NOT NULL
    - `sort_order` INTEGER NOT NULL
    - `active` INTEGER NOT NULL DEFAULT 1

13. **`voice_recordings`**
    - `id` TEXT PK
    - `assessment_id` TEXT NOT NULL REFERENCES `assessments(id)` ON DELETE CASCADE
    - `prompt_id` INTEGER NOT NULL REFERENCES `voice_prompts(id)`
    - `r2_key` TEXT NOT NULL
    - `mime_type` TEXT NOT NULL
    - `byte_size` INTEGER NOT NULL
    - `duration_sec` INTEGER NULL
    - `created_at` TEXT NOT NULL
    - *Constraints:* UNIQUE (`assessment_id`, `prompt_id`)

14. **`determinations`** *(Supports `needs_review` re-evaluation without dead-ends)*
    - `id` TEXT PK
    - `assessment_id` TEXT NOT NULL REFERENCES `assessments(id)` ON DELETE RESTRICT
    - `clinician_id` TEXT NOT NULL REFERENCES `users(id)` ON DELETE RESTRICT
    - `result` TEXT NOT NULL CHECK (`result IN ('fit', 'fit_monitoring', 'needs_review', 'unfit')`)
    - `notes` TEXT NOT NULL
    - `functional_limitations` TEXT NULL
    - `override_justification` TEXT NULL
    - `is_final` INTEGER NOT NULL DEFAULT 1 (`0` for `needs_review` or saved drafts, `1` for final signed outcome)
    - `signed_at` TEXT NOT NULL
    - `certificate_number` TEXT NULL UNIQUE (**64-bit random `ALT-YYYY-XXXXXXXX`**)
    - `certificate_r2_key` TEXT NULL
    - `valid_until` TEXT NULL
    - `signature_b64` TEXT NULL (Ed25519 signature over canonical certificate payload)
    - *Indexes:* `idx_det_assessment (assessment_id, signed_at)`, `idx_det_cert (certificate_number)`, `idx_det_valid (valid_until)`

15. **`audit_logs`** *(Append-Only + Tamper-Evident Triggers)*
    - `seq` INTEGER PRIMARY KEY AUTOINCREMENT
    - `id` TEXT NOT NULL UNIQUE
    - `actor_user_id` TEXT NULL
    - `actor_role` TEXT NULL
    - `action` TEXT NOT NULL (e.g., `auth.login`, `auth.login_failed`, `auth.logout`, `clinical.case_read`, `clinical.sign`, `file.read`, `proctor.checkin`, `proctor.pin_regen`, `station.register`, `station.exit`, `verify.lookup`)
    - `resource_type` TEXT NOT NULL
    - `resource_id` TEXT NULL
    - `ip_hash` TEXT NOT NULL
    - `details_json` TEXT NOT NULL DEFAULT '{}'
    - `prev_hash` TEXT NOT NULL
    - `entry_hash` TEXT NOT NULL
    - `created_at` TEXT NOT NULL
    - *Indexes:* `idx_audit_created (created_at)`, `idx_audit_actor (actor_user_id, created_at)`, `idx_audit_resource (resource_type, resource_id)`

16. **`system_errors` & `system_events`** *(Day-1 self-hosted observability backend)*
    - `system_errors`: `id` TEXT PK, `source` (`api|web`), `level`, `message`, `stack_scrubbed`, `route`, `request_id`, `created_at`
    - `system_events`: `id` TEXT PK, `event_name`, `duration_ms` INTEGER NULL, `status_code` INTEGER NULL, `tags_json` TEXT, `created_at`

### 4.3 SQLite Immutability Triggers (In Migration `0001_init.sql`)
```sql
CREATE TRIGGER trg_audit_logs_no_update
BEFORE UPDATE ON audit_logs
BEGIN
  SELECT RAISE(ABORT, 'audit_logs is append-only: UPDATE forbidden');
END;

CREATE TRIGGER trg_audit_logs_no_delete
BEFORE DELETE ON audit_logs
BEGIN
  SELECT RAISE(ABORT, 'audit_logs is append-only: DELETE forbidden');
END;
```

### 4.4 Mandatory Repository-Layer Tenant Isolation (`TenantContext`)
Because D1 lacks Postgres RLS, **every** repository function touching tenant-owned data must require a typed `TenantContext` constructed by auth middleware (never constructed inside handlers from user input):
- `AgencyRepository`: ALL queries (`listOfficers`, `createOfficer`, `createAssessment`, `listResults`, `canAccessCertificate`) require `ctx.agencyId` in the `WHERE` clause.
- `ProctorRepository`: ALL queries (`listTodayQueue`, `checkInAssessment`, `listWorkstations`, `registerWorkstation`, `resolveAlert`) require `ctx.centerId` in the `WHERE` clause.
- `ClinicalRepository`: Queries filter by `assigned_clinician_id = ctx.userId OR assigned_clinician_id IS NULL` (configurable strict assignment policy via `STRICT_CLINICIAN_ASSIGNMENT` flag) and record an `audit_logs` row on every read.

### 4.5 Clinician Role Model (`Psychiatrist` + `Psychologist`)
- Both Psychiatrists (`clinician_type = 'psychiatrist'`, `MDCN/...`) and Clinical Psychologists (`clinician_type = 'psychologist'`, `NACCP/...`) sign in via `/auth` with **mandatory TOTP MFA** (`mfa_enabled = 1`) and land on `/clinical`.
- **Policy-driven authorization matrix (configurable in `ClinicalPolicyService`):**
  - **Psychiatrist:** Full authority to review cases, save drafts, sign `fit`, `fit_monitoring`, `needs_review`, `unfit`, and execute flagged clinical overrides (generating PDFs).
  - **Clinical Psychologist:** Full authority to review cases, evaluate audio/answers, save clinical notes/drafts, sign `needs_review` (escalating to Psychiatrist) or `unfit` / `fit_monitoring`; configurable flag (`ALLOW_PSYCHOLOGIST_FINAL_FIT`, default `false` for armed firearm clearance so armed `Fit` certificates require an MDCN Psychiatrist signature, or `true` for non-armed `desk` track). Certificate PDFs print the signing clinician's exact title and licensing body (`MDCN` vs `NACCP`).

### 4.6 Dev-Only Seed Rules
- `apps/api/src/db/seed.ts` runs **only** via explicit CLI command (`wrangler d1 execute ... --local` / `bun run db:seed:dev`).
- Must check `if (env.ENVIRONMENT === "production") throw new Error("Refusing to seed demo data in production");`.
- Must seed **both** `Ikeja CBT Centre` and `Yaba CBT Centre` with proctors and workstations (fixing the broken Yaba centre in `seed.json`), plus 1 Agency Admin, 1 Psychiatrist, 1 Psychologist, and 1 System Admin.

---

## 5. Zero-Redis Architecture: Durable Objects, KV & R2

### 5.1 `RateLimiterDO` (Strongly Consistent Sliding-Window & Lockout)
A single lightweight Durable Object class (`apps/api/src/durable-objects/RateLimiterDO.ts`) replaces `src/lib/limits.ts` + Upstash Redis:
- **DO ID Derivation:** `env.RATE_LIMITER.idFromName(`${scope}:${sha256(key)}`)` — isolates each IP/account/station to its own micro-actor (zero global contention!).
- **State inside DO SQLite/Storage:** `{ failures: number[], lockedUntil: number }` (cleaned automatically via DO `alarm()` after lock/window expiration so DO storage never bloats).
- **Configured Scopes:**
  | Scope | Key | Threshold | Window | Lock Duration |
  | :--- | :--- | :--- | :--- | :--- |
  | `LOGIN_IP` | Client IP (`CF-Connecting-IP`) | 20 requests | 15 min | 15 min |
  | `LOGIN_EMAIL` | Normalized lowercase email | 5 failures | 15 min | 15 min |
  | `MFA_USER` | `userId` | 5 failures | 10 min | 15 min |
  | `VERIFY_IP` | Client IP | 30 requests | 1 min | 2 min |
  | `PIN_STATION` | `workstationId` | 5 failures | 15 min | 15 min |
  | `STAFF_EXIT` | `workstationId` or Client IP (if unregistered) | 5 failures | 15 min | 5 min |
  | `TELEMETRY_IP` | Client IP | 60 requests | 1 min | 5 min |

### 5.2 Workstation Heartbeats (`env.HEARTBEATS` KV)
- `GET /api/station/status` writes `await env.HEARTBEATS.put(`ws:${station.id}`, JSON.stringify({ lastSeenAt: nowIso, step }), { expirationTtl: 120 })`.
- `GET /api/proctor/dashboard` reads `Promise.all(centerStations.map(s => env.HEARTBEATS.get(`ws:${s.id}`, "json")))`.
- **Result:** Zero D1 writes from 15-second kiosk polling; workstations automatically appear `"Offline"` 2 minutes after power/network loss.

### 5.3 `StorageService` (Cloudflare R2 Adapter)
- **Strict Magic-Byte Validation (`apps/api/src/services/magicBytes.ts`):**
  - **JPEG Photo (`MAX_PHOTO_BYTES = 5 * 1024 * 1024`):** First 3 bytes MUST equal `0xFF 0xD8 0xFF`. Reject anything else with `400`.
  - **Audio (`MAX_VOICE_BYTES = 10 * 1024 * 1024`):**
    - WebM: First 4 bytes MUST equal `0x1A 0x45 0xDF 0xA3` (EBML header).
    - MP4 / M4A (Safari/iPad fallback): Bytes 4–7 MUST equal `0x66 0x74 0x79 0x70` (`"ftyp"`).
- **UUID Object Keys:** Never use assessment IDs or predictable names (`photos/${crypto.randomUUID()}.jpg`, `voice/${crypto.randomUUID()}.${ext}`, `certificates/${crypto.randomUUID()}.pdf`).
- **HTTP Range Streaming & Secure Headers on `GET /api/files/:folder/:key`:**
  - Strict folder allowlist: `["photos", "voice", "certificates"]`.
  - Reads `Range` header and passes `{ range }` to `env.STORAGE.get(r2Key, { range })`, returning `206 Partial Content` + `Accept-Ranges: bytes` + `Content-Range` so clinician audio scrubbing works smoothly.
  - Mandatory response headers:
    - `Cache-Control: private, no-store`
    - `X-Content-Type-Options: nosniff`
    - `Content-Security-Policy: default-src 'none'; sandbox`
    - `Content-Disposition: inline` (for audio/photo/PDF preview) or `attachment; filename="Alethia-Certificate-${certNo}.pdf"` (on `?download=1`).

### 5.4 Daily Cron Maintenance (`scheduled` handler in `apps/api/src/index.ts`)
- Deletes expired `sessions` (`expires_at < now`) and used/expired `password_reset_tokens`.
- Prunes `system_errors` and `system_events` older than 30 days.
- Exports previous day's `audit_logs` slice as immutable JSONL to R2 (`audit-archives/YYYY/MM/DD.jsonl`) for long-term NDPA archival.

---

## 6. Vendor-Agnostic Observability Service (`ObservabilityService`)

We remove `@sentry/nextjs` completely (`package.json`, `src/instrumentation*.ts`, `src/lib/sentryScrub.ts`, `next.config.ts`) and implement a clean, adapter-based `ObservabilityService` in `packages/shared/src/observability/`.

### 6.1 Mandatory `ClinicalPiiScrubber` (Always Runs First — Non-Bypassable)
Before **any** error, stack trace, breadcrumb, metric, or product event leaves memory or hits any adapter, `ClinicalPiiScrubber.scrub(payload)` executes:
1. **Strips forbidden keys recursively:** `password`, `passwordHash`, `token`, `cookie`, `authorization`, `x-station-unlock`, `pin`, `notes`, `answer`, `answers`, `fullName`, `serviceNumber`, `mfaSecret`, `requestBody`.
2. **Regex redaction on strings/messages/stacks:**
   - Emails → `[email]`
   - Nigerian service numbers (`/\b[A-Z]{2,6}\/\d{2,4}\/\d{2,8}\b/gi`) → `[service-no]`
   - Certificate IDs (`/\bALT-\d{4}-[A-Z0-9]{4,16}\b/gi`) → `[cert-id]`
   - 6-digit PINs in auth/station contexts → `[pin]`
   - Bearer/Hex tokens ≥32 chars → `[token]`
3. **Normalizes dynamic URL path segments:**
   - `/api/verify/ALT-...` → `/api/verify/:certId`
   - `/api/clinical/cases/<uuid>` → `/api/clinical/cases/:id`
   - `/api/files/<folder>/<uuid>` → `/api/files/:folder/:key`

### 6.2 Adapter Contracts (`packages/shared/src/observability/types.ts`)
```ts
export interface IErrorTracker {
  captureException(err: unknown, ctx: ObsContext): Promise<void> | void;
  captureMessage(level: "info" | "warn" | "error", msg: string, ctx: ObsContext): Promise<void> | void;
}
export interface IAnalyticsProvider {
  track(event: string, props: Record<string, string | number | boolean>, ctx: ObsContext): Promise<void> | void;
}
export interface IMonitoringProvider {
  recordMetric(name: string, value: number, unit: "ms" | "count" | "bytes", tags?: Record<string, string>): Promise<void> | void;
}
export interface IObservabilityAdapter extends IErrorTracker, IAnalyticsProvider, IMonitoringProvider {
  flush?(): Promise<void>;
}
```

### 6.3 Included & Future Adapters
- **Day-1 Default (`D1SelfHostedAdapter` + `ConsoleJsonAdapter`):**
  - Writes structured JSON logs to Workers Logs (`console.log` / `console.error`) + inserts scrubbed `system_errors` and `system_events` rows into D1 asynchronously via `executionCtx.waitUntil(...)` (zero added response latency).
- **Frontend Telemetry Client (`apps/web/src/services/observability.ts`):**
  - Hooks `window.addEventListener("error")`, `window.addEventListener("unhandledrejection")`, and React `<AppErrorBoundary>`.
  - Runs `ClinicalPiiScrubber` client-side *before* sending batched telemetry to `POST /api/telemetry/ingest` (first-party URL, immune to ad-blockers!).
- **Plug-and-Play Future Drivers (Zero App Code Changes):**
  - Switching to **Sentry** (errors), **PostHog** (product analytics), or **Datadog** (APM/logs) requires only implementing a ~50-line adapter (using HTTP ingestion APIs directly inside Workers — no heavy Node SDKs!) and toggling `OBS_ERROR_DRIVER` / `OBS_ANALYTICS_DRIVER`.

---

## 7. Complete Hono API Route & Security Middleware Specification

### 7.1 Global Middleware Pipeline (`apps/api/src/middleware/`)
Every request passes through this exact ordered pipeline **before** reaching any feature handler:
1. `requestIdMiddleware`: Sets `c.set("requestId", crypto.randomUUID())` and `X-Request-Id` response header.
2. `securityHeadersMiddleware`: Sets `Strict-Transport-Security: max-age=63072000; includeSubDomains; preload`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=(), usb=(), display-capture=()`.
3. `corsMiddleware`: Explicit allowlist from `env.ALLOWED_ORIGINS.split(",")` (`credentials: true`, **never `*`**).
4. `csrfOriginMiddleware`: For `POST | PUT | PATCH | DELETE` (excluding `GET/HEAD/OPTIONS`), verifies `Origin` (or `Sec-Fetch-Site === "same-origin"`) matches `env.ALLOWED_ORIGINS` and rejects non-JSON/non-multipart `Content-Type` (`text/plain` CSRF defense).
5. `observabilityMiddleware`: Measures latency, catches unhandled exceptions, calls `obs.captureException(err, ...)` (fixing the blind spot in `src/lib/api.ts`!), logs nothing sensitive, and returns `500 { error: "Something went wrong. Please try again.", requestId }`.
6. `globalAuthMiddleware`: **Default-deny** for `/api/*`. Only the explicit narrow public allowlist bypasses user session verification:
   - `GET /api/health`
   - `POST /api/auth/login`, `POST /api/auth/logout`, `POST /api/auth/reset/request`, `POST /api/auth/reset/confirm`
   - `GET /api/verify/:certId`
   - `/api/station/*` (verified separately via `stationAuthMiddleware` requiring `alethia_station` cookie + `x-station-unlock` header as appropriate)
   - `POST /api/telemetry/ingest`
   - All other routes require a valid, non-expired, non-idle-timed-out SHA-256 hashed session in D1 (`alethia_session`) AND `mfa_verified = 1` if `user.mfa_enabled = 1` (except `/api/auth/mfa/*` and `/api/auth/me`), constructing an immutable `TenantContext`.

### 7.2 Complete Endpoint Inventory (Dedicated Feature Files — No Monolithic `[action]` Switch)

| Group | Method & Path | Role / Auth | Key Security & Business Rules |
| :--- | :--- | :--- | :--- |
| **Health** | `GET /api/health` | Public | Verifies D1 `SELECT 1` + binding presence; zero secrets exposed |
| **Auth** | `POST /api/auth/login` | Public (`LOGIN_IP` + `LOGIN_EMAIL` DO limits) | Async `scrypt` + dummy constant-time check on unknown email; if `mfa_enabled=1`, issues pre-MFA session (`mfa_verified=0`) and returns `{ mfaRequired: true }`; else full session |
| | `POST /api/auth/mfa/verify` | Session (`mfa_verified=0`, `MFA_USER` DO limit) | Verifies 6-digit TOTP (`otpauth`, ±1 window), upgrades session `mfa_verified=1`, audits `auth.mfa_verified` |
| | `POST /api/auth/mfa/setup` | Authenticated staff | Generates TOTP secret, encrypts w/ AES-GCM (`MFA_ENCRYPTION_KEY`), activates after 1 valid code verify |
| | `POST /api/auth/logout` | Cookie optional | Deletes `token_hash` from D1 `sessions`, clears cookie with matching `httpOnly`/`sameSite`/`secure` flags, audits `auth.logout` |
| | `GET /api/auth/me` | Authenticated staff | Returns `{ id, email, name, role, clinicianType, licenseNumber, place, mfaEnabled }` |
| | `POST /api/auth/reset/request` & `/confirm` | Public (IP limited) | Uniform `200` response (no email enumeration); 15-min hashed reset token; invalidates all existing sessions on confirm |
| **Agency** | `GET /api/agency/overview` | `agency` | KPIs (total, certified fit, expiring in 30d, pending), scoped strictly by `ctx.agencyId` |
| | `GET /api/agency/officers` | `agency` | Paginated + searchable roster (`name`, `serviceNumber`, `rank`, `track`, latest status, validUntil) |
| | `POST /api/agency/officers` | `agency` | Zod validated; checks uniqueness scoped to `(ctx.agencyId, serviceNumber)` |
| | `PATCH /api/agency/officers/:id` | `agency` | Ownership verified (`officer.agencyId === ctx.agencyId`) |
| | `GET /api/agency/centers` | `agency` | Lists active CBT centres (that have ≥1 active proctor/workstation) |
| | `GET /api/agency/assessments` | `agency` | Paginated + status-filterable results w/ `serviceNumber`, `validUntil`, `certificateUrl` |
| | `POST /api/agency/assessments` | `agency` | Verifies officer belongs to `ctx.agencyId`, max 1 open assessment per officer, date >= now-12h |
| **Proctor** | `GET /api/proctor/dashboard` | `proctor` | Scoped to `ctx.centerId`; reads KV heartbeats; returns today's queue (without plaintext PINs!), alerts, workstation states, live progress |
| | `POST /api/proctor/check-in` | `proctor` | Scoped to `ctx.centerId`; generates 6-digit CSPRNG PIN, stores `pin_hash` + `pin_expires_at = +30m`, returns plaintext PIN **once** in response |
| | `POST /api/proctor/regenerate-pin` | `proctor` | Rotates `pin_hash` & resets 30-min TTL; writes `proctor.pin_regen` audit log |
| | `POST /api/proctor/register-station` | `proctor` | Binds PC to `alethia_station` (`SameSite=Strict`, 30-day TTL), **revokes proctor's `alethia_session` in D1 & clears cookie server-side immediately** |
| | `POST /api/proctor/revoke-station` | `proctor` | Nulls `registration_token_hash`, sets `revoked_at`, detaches active assessment safely |
| | `POST /api/proctor/resolve-alert` | `proctor` | Records `alert_resolved_by` + required verification note, clears `alert_text`, audits |
| **Station** | `GET /api/station/status` | `alethia_station` cookie + optional `x-station-unlock` | Updates KV heartbeat (`ws:<id>`), checks PIN expiry, returns unlocked test state + language questions + prompts |
| | `POST /api/station/unlock-pin` | `alethia_station` cookie (`PIN_STATION` DO limit) | Verifies `pin_hash` and `pin_expires_at > now` in same centre; issues in-memory `unlock_token` (`unlock_hash` stored in D1) |
| | `POST /api/station/not-me` | Station + unlock token (`checked_in` only) | Detaches station & clears unlock, sets `alert_text`, audits |
| | `POST /api/station/photo` | Station + unlock (`checked_in && !photo_key`) | Validates JPEG magic bytes (`FF D8 FF`) & `<=5MB`, uploads UUID key to R2, updates `photo_key` |
| | `POST /api/station/consent-start` | Station + unlock (`checked_in && photo_key`) | Records `consent_version`, `consented_at`, `started_at`, language; sets `in_progress` |
| | `POST /api/station/answer` | Station + unlock (`in_progress`) | Upserts `answers` `(assessment_id, question_id)` |
| | `POST /api/station/voice` | Station + unlock (`in_progress`) | Validates WebM/MP4 magic bytes & `<=10MB` **before** R2 upload, deletes prior clip if re-recorded, upserts `voice_recordings` |
| | `POST /api/station/submit` | Station + unlock (`in_progress`) | Verifies all active questions answered & all prompts recorded; marks `submitted`, clears `pin_hash` & `unlock_hash` |
| | `POST /api/station/staff-exit` | Station cookie or IP (`STAFF_EXIT` DO limit) | Verifies per-centre `staff_exit_code_hash` via async `scrypt`; detaches active test safely; audits |
| **Clinical** | `GET /api/clinical/queue` | `clinician` (Psychiatrist & Psychologist) | Priority-sorted (`URGENT` → `ELEVATED` → `ROUTINE` → oldest `submitted_at`) + search/tier filter; includes `needs_review` (`is_final=0`) cases |
| | `GET /api/clinical/completed` | `clinician` | Paginated history of signed cases |
| | `GET /api/clinical/cases/:id` | `clinician` | Writes `clinical.case_read` audit log; returns officer dossier, photo URL, priority tier, critical triggers, exact contradictory question pairs, answers, voice URLs, prior drafts/notes |
| | `POST /api/clinical/cases/:id/draft` | `clinician` | Saves draft notes without finalizing |
| | `POST /api/clinical/cases/:id/sign` | `clinician` | Enforces clinician-type policy, override justification (`>=20` chars on `URGENT` or `>=5` flags), generates 64-bit unique `certificate_number`, generates Unicode+QR+Ed25519 `pdf-lib` PDF, uploads to R2 **before** D1 `batch` commit (rolls back R2 object if D1 fails!) |
| **Files** | `GET /api/files/:folder/:key` | `clinician` (all) or `agency` (own `certificates/` only) | Audits `file.read`; enforces RBAC + ownership; streams R2 object w/ HTTP `Range` + CSP sandbox headers |
| **Verify** | `GET /api/verify/:certId` | Public (`VERIFY_IP` DO limit) | Returns `{ certificateNumber, status: 'Valid'|'Expired'|'Superseded', officerName, serviceNumber, rank, agency, signedOnWAT, validUntilWAT }`; audits lookup |
| **Telemetry** | `POST /api/telemetry/ingest` | Public (`TELEMETRY_IP` DO limit) | Zod-validated, scrubbed frontend errors/metrics inserted via `ctx.waitUntil` |
| **Admin** | `/api/admin/*` | `admin` (MFA required) | User/clinician provisioning, CBT centre & exit-code management, read-only `audit_logs` viewer + chain verifier |

---

## 8. Frontend Migration Plan (Retaining Existing UI Safely)

> **User Directive:** Keep the existing visual UI/design for now (a new UI design will be supplied separately later), while switching the landing page to **Plain HTML + CSS**, moving the app/portals to **Vite + React 19**, supporting both **Psychiatrists & Psychologists**, and fixing functional/security/accessibility/memory-leak bugs cleanly so the UI is modular and ready for an effortless skin swap later.

### 8.1 `apps/landing/` (Plain HTML5 + CSS3)
- Port the exact layout and aesthetic of `src/app/page.tsx` + `src/components/landing/*` (`Navbar`, `HeroSection`, `PortalAccessSection`, `CbtModelSection`, `SafeguardsSection`, `Footer`) into static `index.html` + `styles/tokens.css` + `styles/main.css` + `<500B` `scripts/nav.js`.
- Self-host `Space Grotesk` and `Inter` WOFF2 files in `apps/landing/assets/fonts/` (no external Google Fonts requests; strict `font-src 'self'` CSP in `_headers`).
- **Clean fixes applied during port (keeping existing look):**
  - Fix `--color-alethia-[#F8F9FA]` syntax error in CSS.
  - Fix tautological copy in Safeguards (*"Standardised questionnaire, identical at every centre"* → clear non-repetitive sentence) and standardize on Nigerian/British English (`centre`, `standardised`).
  - Align Navbar anchor link order (`Portals`, `How it works`, `Safeguards`) with page section order and link CTA targets cleanly to `https://app.alethia.ng/...`.
  - Add `Verify a Certificate` link + NDPA/non-emergency clinical disclaimer to the Footer.
  - Add `aria-expanded` / `aria-controls` on mobile nav button and `focus-visible` outlines.

### 8.2 `apps/web/` (Vite 6 + React 19 + TypeScript + Tailwind v4)
- **Preserve current UI layout, colors, and component structure** while decomposing monolithic Next.js files (`src/components/ui.tsx`, `src/app/officer-station/page.tsx`) into clean feature modules so your future new UI drops in cleanly per feature:
  - `features/auth/` (Login + TOTP MFA modal/step + Password reset)
  - `features/agency/` (Existing `Officers` / `Schedule` / `Results` tabs + render `data.agency`, `r.serviceNumber`, `validUntil`, `<form>` submit, remove forced 900ms tab switch)
  - `features/proctor/` (Existing `Today` / `Stations` / `Live` tabs + confirmation modal on `Register this computer` + readable error outside red alert banner + PIN display modal w/ Regenerate + offline/polling error banner)
  - `features/station/` (Existing 6-step layout + fix `URL.revokeObjectURL` leak + IndexedDB draft queue + explicit `Next →`/`← Back` + Safari `audio/mp4` recording fallback + live mic input level bar + photo preview/retake + language selector wired to the 5-language `BASELINE_SLOTS` + upfront "No time limit" & confidentiality notice + focus-trapped Staff Exit modal)
  - `features/clinical/` (Existing `/psychiatrist` layout generalized to **Psychiatrist & Psychologist**: displays clinician role & license in shell, surfaces `URGENT`/`ELEVATED`/`ROUTINE` priority badges & sorted queue, shows exact contradictory question pairs under Consistency, adds pre-signature confirmation modal, shows Download PDF + `Next case →` after signing, handles `needs_review` re-evaluation)
  - `features/verify/` (Existing `/verify` layout + displays Service Number, Rank, Certificate Number, and distinct amber `Expired` vs red `Superseded` pills)
- **Global Fixes in `apps/web`:**
  - Persistent offline / post-load error banner in `PortalShell` whenever TanStack Query `isError` is true (never hide errors once `data` exists).
  - Visibility-aware polling (`refetchInterval: 5000`, `refetchIntervalInBackground: false`).
  - Fix `VoicePlayer` event-listener leak and reset playback state when `src` changes; add playback speed toggle (`1×`, `1.25×`, `1.5×`).
  - Fix WCAG contrast tokens (`#767d78` resting input borders, `#9aa29d` dark muted text, `#5c635e` light muted text, `focus-visible:ring-2`, `IBM Plex Mono` + `tabular-nums`, proper `<h1>` per portal).

---

## 9. Step-by-Step Phased Execution Roadmap (Phases 0–6)

Agents pick up one phase at a time (Phases 4 and 5 can run in parallel once Phase 1 + Phase 3 API contracts are locked).

### Phase 0 — Repository Bootstrap & Dead-Asset Purge
**Goal:** Establish the clean Bun workspace monorepo, eliminate 116 MB of dead assets and `@sentry/nextjs`, and add CI guardrails.
- **Steps:**
  1. Create a migration branch (`git checkout -b feat/cloudflare-bun-vite`).
  2. Harvest reusable clinical content (`BASELINE_SLOTS`, 5-language translations, `FOCUS_MODULE_DEFINITIONS` reference) from `src/lib/clinical/questionModules.ts` before removing legacy Next.js files.
  3. Delete Next.js/Vercel/Sentry/dead artifacts once ported or backed up in git history: `public/assets/sjt/` (113 files, 116.11 MB), `v2/` (352 KB), unused starter SVGs + `logo.jpg`, `@sentry/nextjs`, `src/instrumentation*.ts`, `src/lib/sentryScrub.ts`, `src/lib/siteUrl.ts`, empty `docs/assessment-rubric.json`, and stale `security/reports/*` & `security/plans/*` (replace with a clean `security/README.md` noting re-audit scheduled in Phase 6).
  4. Initialize root `package.json` with Bun workspaces (`apps/*`, `packages/*`), strict root `tsconfig.base.json`, ESLint config (`@typescript-eslint/no-explicit-any: "error"`), `.env.example`, and `apps/api/.dev.vars.example`.
  5. Verify `.gitignore` excludes `.env*`, `.dev.vars`, `.wrangler/`, `dist/`, and `node_modules/`.
  6. Add `.github/workflows/ci.yml` running `bun install --frozen-lockfile`, `bun run typecheck`, `bun run lint`, `bun test`, and `bun run build`.
- **Verification Gate:** `git ls-files .env*` returns empty; `du -sh .` drops by >115 MB; `bun install` creates `bun.lock` cleanly; CI workflow parses cleanly.

---

### Phase 1 — `packages/shared`: Schemas, Clinical Engine & `ObservabilityService`
**Goal:** Build the single source of truth shared between `apps/api` and `apps/web` with 100% unit test coverage on scoring, time, and PII scrubbing.
- **Files to Create:**
  - `packages/shared/src/schemas/*.ts` (Zod schemas for auth, MFA, agency, proctor, station, clinical, verify, telemetry, admin)
  - `packages/shared/src/clinical/questions.ts` (20 clean standardized baseline questions + 5-language translations + `FIELD`/`DESK` track support + explicit `pairGroup` & `isCritical` metadata)
  - `packages/shared/src/clinical/scoring.ts` (`evaluateAssessment()` keyed strictly by `questionId` — returns `highFlags`, `moderateFlags`, `totalScore`, `tier: "URGENT" | "ELEVATED" | "ROUTINE"`, `criticalTriggers`, `consistencyPct`, `contradictoryPairs[]`, `flaggedItems[]`)
  - `packages/shared/src/time/wat.ts` (deterministic UTC → WAT `UTC+1` formatters using `Intl.DateTimeFormat(..., { timeZone: "Africa/Lagos" })`)
  - `packages/shared/src/observability/scrubber.ts`, `types.ts`, `service.ts`
  - `packages/shared/tests/scoring.test.ts`, `scrubber.test.ts`, `wat.test.ts`
- **Verification Gate:** `bun test packages/shared` passes 100% of unit tests (including `Q10`/`Q13`/`Q20` critical trigger tests, contradictory pair detection, `Africa/Lagos` date parity, and PII scrubbing of emails/service numbers/cert IDs/PINs/tokens).

---

### Phase 2 — `apps/api`: D1 Schema, Triggers, `RateLimiterDO`, R2 Storage & Dev Seed
**Goal:** Stand up the Cloudflare Workers data, storage, and security primitives locally via Wrangler.
- **Files to Create:**
  - `apps/api/wrangler.toml`, `apps/api/drizzle.config.ts`, `apps/api/src/env.ts`
  - `apps/api/src/db/schema.ts` & `apps/api/migrations/0001_init.sql` (all 16 tables + indexes + `trg_audit_logs_no_update` / `trg_audit_logs_no_delete` triggers)
  - `apps/api/src/durable-objects/RateLimiterDO.ts`
  - `apps/api/src/services/crypto.ts` (async `scrypt`, `timingSafeEqual`, `sha256Hex`, AES-256-GCM MFA secret encryption, Ed25519 certificate signing)
  - `apps/api/src/services/magicBytes.ts` & `apps/api/src/services/storage.ts` (R2 adapter w/ UUID keys + HTTP `Range` support)
  - `apps/api/src/services/observability.ts` (`D1SelfHostedAdapter` + `ConsoleJsonAdapter` wired to `ObservabilityService`)
  - `apps/api/src/repositories/*.ts` (strictly requiring `TenantContext`)
  - `apps/api/src/db/seed.ts` (dev-only CLI seed: `Ikeja` + `Yaba` centres both w/ proctors & workstations, `agency`, `psychiatrist`, `psychologist`, `admin`, sample officers & assessments)
- **Verification Gate:**
  - `wrangler d1 migrations apply alethia-db-dev --local` succeeds.
  - `bun run db:seed:dev` populates local D1 + R2 sample files and throws if `ENVIRONMENT=production`.
  - Unit tests verify SQLite triggers reject `UPDATE` and `DELETE` on `audit_logs`, `magicBytes` rejects disguised `.exe`/`.html`/`.svg` payloads with `image/jpeg` MIME, and `RateLimiterDO` enforces exact window lockouts.

---

### Phase 3 — `apps/api`: Hono Middleware, Endpoints & PDF/QR Service
**Goal:** Implement the complete hardened API and verify every route and RBAC boundary via `bun test`.
- **Files to Create:**
  - `apps/api/src/middleware/*.ts` (`requestId`, `headers`, `cors`, `csrf`, `observability`, `auth`, `rateLimit`)
  - `apps/api/src/services/pdf.ts` (`pdf-lib` + `qrcode` + embedded Unicode-capable font + Ed25519 signature + `https://app.alethia.ng/verify?code=<64-bit-id>` QR)
  - `apps/api/src/services/email.ts` (`IEmailService` adapter — console logger in dev, Resend/Brevo HTTP fetch in prod)
  - `apps/api/src/features/{health,auth,agency,proctor,station,clinical,files,verify,telemetry,admin}/*.ts`
  - `apps/api/src/index.ts` (Hono app + `RateLimiterDO` export + `scheduled` cron handler)
  - `apps/api/tests/integration/*.test.ts` (running against Miniflare / Wrangler unstable_dev or `wrangler dev`)
- **Verification Gate (`bun test apps/api`):**
  - Unauthenticated requests to every protected route return `401`.
  - Cross-agency officer/assessment/certificate requests return `403`.
  - Proctor `register-station` immediately invalidates proctor `alethia_session` cookie (`401` on reuse).
  - Station `photo` fails if `status !== "checked_in"` or already has `photo_key`; `voice` fails if `status !== "in_progress"` or invalid magic bytes.
  - `RateLimiterDO` returns `429` after threshold on login IP, login email, verify IP, PIN, and staff-exit.
  - Full E2E API lifecycle passes: Officer add → Schedule → Check-in (hashed PIN) → Unlock → Photo → Consent → 20 Answers → 3 Voice → Submit → Psychiatrist/Psychologist Queue (`URGENT` sorted first) → Read Audit Log written → Sign `Fit` (64-bit cert ID + QR PDF in R2) → Agency downloads PDF → Public `/api/verify/:certId` returns `Valid` (WAT dates).

---

### Phase 4 — `apps/landing`: Plain HTML5 + CSS3 Marketing Site
**Goal:** Deliver a zero-JS-framework, ultra-fast, accessible marketing site matching current visual design (ready for future redesign swap).
- **Files to Create:**
  - `apps/landing/index.html`, `apps/landing/styles/tokens.css`, `apps/landing/styles/main.css`, `apps/landing/scripts/nav.js`
  - `apps/landing/assets/fonts/` (self-hosted WOFF2) & `apps/landing/assets/ALETHIA.png`
  - `apps/landing/_headers` (strict `default-src 'self'`, `script-src 'self'`, `style-src 'self'`, `font-src 'self'`, `frame-ancestors 'none'`, HSTS, nosniff)
- **Verification Gate:**
  - Zero console errors, zero external font/CDN network calls.
  - W3C HTML/CSS check passes; Lighthouse Performance ≥ 98, Accessibility ≥ 95, Best Practices = 100, SEO ≥ 95.

---

### Phase 5 — `apps/web`: Vite + React 19 Multi-Role Dashboard & Kiosk
**Goal:** Port all 6 routes (`auth`, `agency`, `proctor`, `officer-station`, `clinical`, `verify`) cleanly into Vite while retaining the current UI aesthetics and fixing all identified functional, memory-leak, contrast, and UX bugs.
- **Files to Create:**
  - Vite scaffold + Tailwind v4 + React Router v7 + TanStack Query v5 + Zustand v5 + `idb-keyval`
  - `apps/web/public/_headers` (granting `camera=(self), microphone=(self)` **only** on `/officer-station*` and `camera=(), microphone=()` everywhere else!) + `apps/web/public/_redirects`
  - All feature modules under `apps/web/src/features/` + `apps/web/src/components/` + `apps/web/src/services/` + `apps/web/src/stores/`
  - Playwright E2E suite (`apps/web/e2e/full-lifecycle.spec.ts`)
- **Verification Gate:**
  - `bun run --filter web typecheck && bun run --filter web lint && bun run --filter web build` succeeds cleanly.
  - Playwright E2E passes full lifecycle (Agency → Proctor check-in & station reg → Officer station w/ mock camera/mic → Clinician review & sign → Agency PDF download → Public Verify) on Chromium, plus Safari/WebKit audio MIME check.
  - Verify `VoicePlayer` & `VoiceStep` have zero listener/blob-URL leaks, and persistent offline banners appear when API stops responding mid-session.

---

### Phase 6 — Cloudflare Production Deployment, Security Re-Audit & Pilot Go-Live
**Goal:** Deploy to Cloudflare Pages & Workers Paid, verify all production security controls, and produce an accurate `security/AUDIT_SUMMARY.md`.
- **Steps:**
  1. Provision Cloudflare Workers Paid plan (`$5/mo`).
  2. Create production D1 (`alethia-db-prod`), R2 (`alethia-media-prod`, private bucket, default encryption enabled, zero public bucket access), and KV (`alethia-heartbeats-prod`); update `wrangler.toml` `[env.production]`.
  3. Set production secrets via `wrangler secret put`: `CERT_SIGNING_PRIVATE_KEY`, `MFA_ENCRYPTION_KEY`, `IP_HASH_PEPPER`, `EMAIL_API_KEY`.
  4. Run `wrangler d1 migrations apply alethia-db-prod --remote`. Bootstrap the initial System Admin & agency/centre records via one-time secure admin provisioning script (never demo passwords!).
  5. Deploy `apps/api` (`wrangler deploy --env production`) bound to `app.alethia.ng/api/*`.
  6. Deploy `apps/landing` (`wrangler pages deploy` → `alethia.ng`) and `apps/web` (`wrangler pages deploy` → `app.alethia.ng`).
  7. Run live production smoke & security verification tests (`scripts/smoke-test.ts`) + write updated `security/AUDIT_SUMMARY.md` reflecting the live Cloudflare architecture.
- **Note for Future Phase 7 (Drop-in New UI):** Because `apps/landing` is pure semantic HTML/CSS and `apps/web` cleanly separates `services/` + `stores/` + TanStack Query hooks from JSX presentation in `features/*`, applying your upcoming AI-generated UI design will only replace CSS/JSX presentation components — zero API, D1, R2, security, or state-machine rewrites required.

---

## 10. Agent Rules, Security Gate & Definition of Done

Every agent executing work from `PROD_WORK.md` **must** obey `.agents/AGENTS.md` and pass every check below before marking any phase complete:

1. **Secrets & Credentials:** Zero API keys, DB tokens, exit codes, or demo passwords in `apps/web/`, `apps/landing/`, or committed `.env` files. Verify `git ls-files '*.env*' '*.dev.vars'` is empty.
2. **Auth & Ownership:** Auth middleware runs **before** every protected handler; every route taking a resource ID verifies tenant ownership (`ctx.agencyId` / `ctx.centerId` / `ctx.userId`) in the repository layer.
3. **Input, Uploads & Output:** Every payload validated with Zod via `@hono/zod-validator`; uploads verified by magic bytes (`FF D8 FF`, `1A 45 DF A3`, `ftyp`), renamed to UUIDs, stored on R2 (never app origin); zero `dangerouslySetInnerHTML` / `innerHTML` without DOMPurify.
4. **Password & Token Security:** Async `scrypt` (`nodejs_compat`), SHA-256 hashed sessions/PINs/station tokens/reset tokens, TOTP MFA for clinicians & admins, `httpOnly + secure + sameSite` cookies.
5. **Security Headers & CORS:** Explicit `ALLOWED_ORIGINS` (never `*`), `HSTS`, `CSP`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, route-scoped `Permissions-Policy`.
6. **Observability & Error Handling:** Zero stack traces, SQL errors, or PII in API responses (`500` returns generic message + `requestId`); all uncaught errors and client telemetry routed through `ObservabilityService` + `ClinicalPiiScrubber`.
7. **Pinned Dependencies & Lockfile:** Exact versions in every `package.json` (no `^` or `~`); `bun.lock` committed.
8. **CI Verification:** `bun run typecheck`, `bun run lint`, `bun test`, `bun run build`, and Playwright E2E must all pass after the final edit of each phase.
