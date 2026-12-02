# Alethia Security & Quality Audit Summary

**Audit Date:** 2026-12-02  
**Branch:** `feat/cloudflare-redesign`  
**Scope:** Full offline stack audit across `packages/shared`, `apps/api` (Cloudflare Workers + Hono + D1 + R2 + KV + Durable Objects), `apps/web` (Vite + React 19 + TypeScript), and `apps/landing` (static HTML5/CSS3).

---

## 1. Executive Summary

All security gates defined in `.agents/AGENTS.md` and `PROD_WORK.md` §10 were audited against source files, build artifacts, unit/integration suites, and a live offline Playwright Chromium E2E suite running against local `wrangler dev`, `vite`, and `apps/landing`.

| Area | Status | Evidence & Verified Controls |
|---|---|---|
| Secrets & Environment Hygiene | **PASS** | `git ls-files '*.env*' '*.dev.vars*'` returns only `.env.example` and `apps/api/.dev.vars.example`. Zero secrets or `VITE_*` credentials in `apps/web/src`, `apps/web/dist`, or `apps/landing`. |
| Authentication, MFA & Session Lifecycle | **PASS** | `globalAuthMiddleware` runs globally before `/api/*` handlers (`401` default-deny). SHA-256 hashed session tokens in D1 (`12h` absolute, `30m` idle timeout). Mandatory TOTP MFA for `admin` & `clinician` with AES-256-GCM encrypted secrets. |
| RBAC & Tenant Isolation | **PASS** | Route-level `requireRole(...)` + repository-level scoping (`ctx.agencyId`, `ctx.centerId`, `ctx.userId`). NDPA wall blocks `agency` role from `photos`, `voice`, and `videos` (`403`). Proctor `/register-station` atomically deletes proctor session (`401` on reuse). |
| Input Validation & SQL Safety | **PASS** | All JSON & query parameters validated with Zod (`@hono/zod-validator`). Parameterized Drizzle ORM and bound D1 statements only; zero SQL string interpolation. |
| File Upload & R2 Storage Hardening | **PASS** | Magic-byte inspection (`FF D8 FF` JPEG, `1A 45 DF A3` WebM, `ftyp` MP4/M4A), size caps (`5/10/50 MB`), server-generated UUID R2 keys, `private, no-store`, `nosniff`, `CSP: default-src 'none'; sandbox`, HTTP `206` byte-range streaming. |
| Security Headers, CORS, CSRF & Rate Limits | **PASS** | Global HSTS, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, explicit `ALLOWED_ORIGINS` CORS/CSRF origin checks, `RateLimiterDO` across 7 scopes (`429` lockouts). |
| Audit Log & Clinical Governance | **PASS** | Append-only D1 `audit_logs` protected by `trg_audit_logs_no_update` and `trg_audit_logs_no_delete` triggers + SHA-256 hash chain (`GET /api/admin/audit/verify`). Ed25519 signed PDFs with embedded QR verification links. |
| Observability & PII Scrubbing | **PASS** | Generic `500` JSON responses with `requestId` (no stack traces/SQL leaks). `ClinicalPiiScrubber` redacts sensitive keys, emails, service numbers, cert IDs, PINs, and tokens. |
| Code Quality, Dependencies & Offline Assets | **PASS** | Strict TypeScript (`noUncheckedIndexedAccess`), ESLint (`no-explicit-any: error`), zero `any` / `@ts-ignore` / `eslint-disable` / `dangerouslySetInnerHTML` / `innerHTML`. Exact pinned dependency versions (`bun.lock`). Self-hosted WOFF2 fonts; zero external CDN requests. |

---

## 2. Offline Cloudflare Architecture Verified

1. **`packages/shared`**:
   - Zod schemas (`src/schemas/*.ts`), deterministic ID-keyed clinical evaluation engine (`src/clinical/scoring.ts`), 20 baseline items + 3 voice prompts across 5 languages (`src/clinical/questions.ts`), WAT (`UTC+1`) date/time utilities (`src/time/wat.ts`), and `ObservabilityService` + `ClinicalPiiScrubber` (`src/observability/`).
2. **`apps/api`** (Cloudflare Worker):
   - **D1 (`DB`)**: 16 relational tables + indexes + `trg_audit_logs_no_update` / `trg_audit_logs_no_delete` triggers (`migrations/0001_init.sql`).
   - **R2 (`STORAGE`)**: Private media storage (`photos/`, `voice/`, `videos/`, `certificates/`, plus daily `audit-archives/YYYY/MM/DD.jsonl`).
   - **KV (`HEARTBEATS`)**: Workstation online presence (`ws:<id>`, 120s TTL).
   - **Durable Object (`RATE_LIMITER` / `RateLimiterDO`)**: Atomic sliding-window and lockout enforcement (`src/durable-objects/RateLimiterDO.ts`).
   - **Daily Cron (`0 2 * * *`)**: Prunes expired sessions, used/expired tokens, 30-day telemetry, and archives prior UTC day's `audit_logs` to R2 (`src/index.ts`).
3. **`apps/web`** (Vite + React 19 + Tailwind v4 SPA):
   - Multi-role portals (`/auth`, `/mfa-setup`, `/invite`, `/reset-password`, `/agency`, `/proctor`, `/officer-station`, `/clinical`, `/clinical/cases/:id`, `/admin`, `/verify`).
   - Offline IndexedDB draft buffering (`idb-keyval` in `src/services/offlineQueue.ts`), continuous `MediaRecorder` webcam capture, `VoicePlayer` & `SessionVideoPlayer` cleanup on unmount, and Cloudflare Pages `_headers` granting `camera=(self), microphone=(self)` only on `/officer-station*`.
4. **`apps/landing`** (Static HTML5 + CSS3 + minimal `nav.js`):
   - Self-hosted WOFF2 fonts (`Source Serif 4`, `Public Sans`, `JetBrains Mono`) and `ALETHIA.png`, strict CSP (`style-src 'self'; script-src 'self'`), zero external CDN calls.

---

## 3. Verification Commands & Observed Results

All checks below were executed cleanly after the final code edits:

1. **Secrets & Static Pattern Scan**:
   - `git ls-files '*.env*' '*.dev.vars*'` → `.env.example`, `apps/api/.dev.vars.example` (zero secrets tracked).
   - `rg` scan across `apps/` and `packages/` for `: any`, `as any`, `<any>`, `@ts-ignore`, `@ts-expect-error`, `eslint-disable`, `dangerouslySetInnerHTML`, `.innerHTML`, and external CDNs (`fonts.googleapis`, `fonts.gstatic`, `cdn.jsdelivr`, `unpkg.com`, `cdnjs.cloudflare`) → **CLEAN** (0 matches).
   - `rg` scan across `apps/web/dist/` for secrets and external font CDNs → **DIST_CLEAN** (0 matches).
   - `rg` SQL safety scan across `apps/` and `packages/` → **NO_RAW_SQL_INTERP** (0 matches).
   - `package.json` dependency pin check across root, `apps/*`, and `packages/*` → **PIN_CHECK_DONE** (0 unpinned `^`/`~`/`*`/`latest` specifiers).

2. **Typecheck, Lint, Unit & Integration Suites, and Build**:
   - `bun run typecheck`:
     - `@alethia/shared typecheck`: **PASS**
     - `@alethia/api typecheck` (`tsconfig.json` + `tsconfig.test.json`): **PASS**
     - `@alethia/web typecheck` (includes `src/` and `e2e/`): **PASS**
   - `bun run lint` (`eslint .`): **PASS** (0 errors, 0 warnings).
   - `bun test packages/shared apps/api/tests`: **40 pass, 0 fail (808 `expect()` calls across 8 files)**:
     - `packages/shared/tests/schemas.test.ts`: 4 pass
     - `packages/shared/tests/scoring.test.ts`: 7 pass
     - `packages/shared/tests/scrubber.test.ts`: 3 pass
     - `packages/shared/tests/wat.test.ts`: 3 pass
     - `apps/api/tests/crypto-and-magic.test.ts`: 7 pass
     - `apps/api/tests/api-e2e.test.ts`: 7 pass
     - `apps/api/tests/integration/full-lifecycle.integration.test.ts`: 1 pass
     - `apps/api/tests/integration/security-and-auth.integration.test.ts`: 8 pass
   - `bun run build` (`@alethia/web`): **PASS** (`dist/index.html`, `dist/assets/index-*.css`, `dist/assets/index-*.js` built cleanly).

3. **Full-Stack Offline Playwright E2E Suite (`bun run test:e2e`)**:
   - Boots fresh local D1 (`wrangler d1 migrations apply alethia-db-dev --local -y` + `bun run db:seed:dev`), `wrangler dev --local --ip 127.0.0.1 --port 8787`, `vite --host 127.0.0.1 --port 5173`, and static landing server on `127.0.0.1:4173`, running Chromium with `--use-fake-ui-for-media-stream` and `--use-fake-device-for-media-stream`:
   - **2 passed, 0 failed**:
     1. `Landing page loads offline assets cleanly with zero console or CDN errors` (**4.4s**): verified `ALETHIA.png` (`naturalWidth > 0`), self-hosted fonts, zero console/page errors, zero failed requests, zero external CDN requests, anchor/FAQ `<details>` behavior, and link navigation to `/verify`.
     2. `End-to-end Admin -> Agency -> Proctor -> Kiosk -> Clinician -> Agency PDF -> Public Verify` (**56.3s**):
        - **Admin**: login + live TOTP MFA, invited clinician (`Dr. Adaora Okafor`), verified audit log table and `GET /api/admin/audit/verify` hash chain integrity (`valid: true`).
        - **Agency**: login, tested `Import CSV` modal (2 sample officers added), added `Sgt. Yakubu Danladi` (`NPF/2025/99102`), booked WAT slot at Ikeja CBT Centre, verified `Booked` row status.
        - **Invigilator**: login, checked in officer and captured 6-digit PIN, registered workstation `WS-09`, landed on `/officer-station`, and verified `GET /api/auth/me` immediately returned `401`.
        - **Officer Kiosk**: unlocked with 6-digit PIN, accepted NDPA consent, completed webcam/mic/chime hardware check, captured/retaken/confirmed identity JPEG, completed all 20 questions (including typed Q18 and flags triggering `URGENT` + contradiction `[3, 9]`), recorded & played back 3 spoken prompts, uploaded session WebM video + submitted (`20 of 20 questions · 3 of 3 spoken answers`).
        - **Clinician**: login + live TOTP MFA, verified `URGENT` queue sorting, inspected dossier (check-in photo, session `<video>` + chapter seek, `VoicePlayer`, flags & contradictory pairs), signed `Fit for duty` with override justification & attestation, and downloaded `%PDF-` certificate.
        - **Agency & Public Verify**: Agency downloaded `%PDF-` certificate; `/verify?code=<certNo>` rendered `Valid` with WAT issue/expiry dates; verified `Expired` (`ALT-2025-7B19D4E03A8C5521`), `No longer active` (`ALT-2026-5E92A1F0C47B8834`), and `No certificate with that number` (`ALT-2026-00000000`); zero `pageerror` events and zero external requests.

---

## 4. Residual Findings & Phase 6 Production Deployment Checklist

1. **Provision Cloudflare Production Resources**:
   - Ensure Workers Paid plan is active (required for `RateLimiterDO` SQLite-backed Durable Objects and R2/D1 scale).
   - Create production D1 (`alethia-db-prod`), private R2 bucket (`alethia-media-prod`, public access disabled), and KV namespace (`alethia-heartbeats-prod`), and populate `[env.production]` IDs in `apps/api/wrangler.toml`.
2. **Configure Production Secrets (`wrangler secret put --env production`)**:
   - `MFA_ENCRYPTION_KEY` (64-char hex 256-bit key)
   - `IP_HASH_PEPPER` (random 32+ char secret)
   - `CERT_SIGNING_PRIVATE_KEY` (generated Ed25519 PKCS#8 PEM/base64 private key — note development fallback is disabled when `ENVIRONMENT !== "development"`)
   - `EMAIL_API_KEY` (Resend API key) and `EMAIL_FROM`
3. **Apply Remote Migrations & Bootstrap Initial Admin**:
   - Run `wrangler d1 migrations apply alethia-db-prod --remote`.
   - **Never** run `apps/api/src/db/seed.ts` against production (`ENVIRONMENT=production` fails closed). Provision the initial System Admin, accredited CBT centres, and agencies via a secure one-time bootstrap using invite links (`admin.routes.ts` / `invite/accept`) and mandatory TOTP enrollment.
4. **Update Marketing Links for Production Domain**:
   - Update `http://localhost:5173/auth` and `http://localhost:5173/verify` links in `apps/landing/index.html` to `https://app.alethia.ng/auth` and `https://app.alethia.ng/verify` prior to deploying `apps/landing` to Cloudflare Pages (`alethia.ng`).
5. **Deploy & Verify Pages Security Headers**:
   - Deploy `apps/api` (`wrangler deploy --env production` bound to `app.alethia.ng/api/*`), `apps/web` (`wrangler pages deploy` → `app.alethia.ng`), and `apps/landing` (`wrangler pages deploy` → `alethia.ng`).
   - Verify live HTTP responses from Cloudflare Pages enforce `_headers` (`Permissions-Policy: camera=(self), microphone=(self)` scoped exclusively to `/officer-station*`, HSTS, CSP, `X-Frame-Options: DENY`) and verify `ENVIRONMENT="production"` enforces `Secure` flags on `alethia_session` and `alethia_station` cookies.
