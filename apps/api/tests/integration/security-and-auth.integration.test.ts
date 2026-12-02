import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  BASELINE_QUESTIONS,
  CONSENT_NOTICE_TEXT,
  CURRENT_CONSENT_VERSION,
  VOICE_PROMPTS,
} from "@alethia/shared";
import * as OTPAuth from "otpauth";
import { getPlatformProxy } from "wrangler";
import type { Bindings } from "../../src/env";
import { AuditRepository } from "../../src/repositories/audit.repository";
import {
  encryptMfaSecret,
  scryptHash,
  sha256Hex,
} from "../../src/services/crypto";

const API_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../.."
);
const ORIGIN = "http://localhost:5173";

const MINIMAL_JPEG = new Uint8Array([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01,
  0x01, 0x01, 0x00, 0x48, 0x00, 0x48, 0x00, 0x00, 0xff, 0xdb, 0x00, 0x43,
  0x00, 0x03, 0x02, 0x02, 0x03, 0x02, 0x02, 0x03, 0x03, 0x03, 0x03, 0x04,
  0x03, 0x03, 0x04, 0x05, 0x08, 0x05, 0x05, 0x04, 0x04, 0x05, 0x0a, 0x07,
  0x07, 0x06, 0x08, 0x0c, 0x0a, 0x0c, 0x0c, 0x0b, 0x0a, 0x0b, 0x0b, 0x0d,
  0x0e, 0x12, 0x10, 0x0d, 0x0e, 0x11, 0x0e, 0x0b, 0x0b, 0x10, 0x16, 0x10,
  0x11, 0x13, 0x14, 0x15, 0x15, 0x15, 0x0c, 0x0f, 0x17, 0x18, 0x16, 0x14,
  0x18, 0x12, 0x14, 0x15, 0x14, 0xff, 0xc0, 0x00, 0x0b, 0x08, 0x00, 0x01,
  0x00, 0x01, 0x01, 0x01, 0x11, 0x00, 0xff, 0xc4, 0x00, 0x14, 0x00, 0x01,
  0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
  0x00, 0x00, 0x00, 0x09, 0xff, 0xc4, 0x00, 0x14, 0x10, 0x01, 0x00, 0x00,
  0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
  0x00, 0x00, 0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00,
  0xd2, 0xcf, 0x20, 0xff, 0xd9,
]);

const MINIMAL_WEBM = new Uint8Array([
  0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81, 0x01, 0x42, 0xf7, 0x81,
  0x01, 0x42, 0xf2, 0x81, 0x04, 0x42, 0xf3, 0x81, 0x08, 0x42, 0x82, 0x84,
  0x77, 0x65, 0x62, 0x6d, 0x42, 0x87, 0x81, 0x02, 0x42, 0x85, 0x81, 0x02,
  0x18, 0x53, 0x80, 0x67, 0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x10,
]);

function splitMigrationStatements(sqlText: string): string[] {
  const raw = sqlText
    .split(/;\s*\n/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  const merged: string[] = [];
  for (let i = 0; i < raw.length; i++) {
    let cur = raw[i]!;
    if (
      cur.toUpperCase().includes("CREATE TRIGGER") &&
      !cur.toUpperCase().endsWith("END")
    ) {
      while (i + 1 < raw.length && !cur.toUpperCase().endsWith("END")) {
        i++;
        cur = `${cur};\n${raw[i]!}`;
      }
    }
    merged.push(cur);
  }
  return merged;
}

function getSetCookieHeaders(res: Response): string[] {
  return typeof res.headers.getSetCookie === "function"
    ? res.headers.getSetCookie()
    : [];
}

function extractCookies(res: Response): Record<string, string> {
  const cookies: Record<string, string> = {};
  for (const raw of getSetCookieHeaders(res)) {
    const first = raw.split(";")[0];
    if (!first) continue;
    const eq = first.indexOf("=");
    if (eq > 0) {
      cookies[first.slice(0, eq).trim()] = first.slice(eq + 1).trim();
    }
  }
  return cookies;
}

function totpCode(secretBase32: string, email: string): string {
  const totp = new OTPAuth.TOTP({
    issuer: "Alethia",
    label: email,
    algorithm: "SHA1",
    digits: 6,
    period: 30,
    secret: OTPAuth.Secret.fromBase32(secretBase32),
  });
  return totp.generate();
}

async function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      if (!addr || typeof addr === "string") {
        server.close();
        reject(new Error("Failed to bind ephemeral port"));
        return;
      }
      const port = addr.port;
      server.close(() => resolve(port));
    });
    server.on("error", reject);
  });
}

describe("Wave 1 Security & Tenancy Integration Audit", () => {
  let tmpPersistRoot = "";
  let baseUrl = "";
  let wranglerProc: ReturnType<typeof Bun.spawn> | null = null;

  const agencyAId = "10000000-0000-4000-8000-000000000001";
  const agencyBId = "10000000-0000-4000-8000-000000000002";
  const centerIkejaId = "20000000-0000-4000-8000-000000000001";
  const centerYabaId = "20000000-0000-4000-8000-000000000002";

  const adminId = "30000000-0000-4000-8000-000000000001";
  const agencyAUserId = "30000000-0000-4000-8000-000000000002";
  const agencyBUserId = "30000000-0000-4000-8000-000000000003";
  const proctorIkejaId = "30000000-0000-4000-8000-000000000004";
  const proctorYabaId = "30000000-0000-4000-8000-000000000005";
  const psychId = "30000000-0000-4000-8000-000000000006";
  const noMfaClinicianId = "30000000-0000-4000-8000-000000000007";
  const mfaLockoutUserId = "30000000-0000-4000-8000-000000000008";

  const officerAId = "40000000-0000-4000-8000-000000000001";
  const officerBId = "40000000-0000-4000-8000-000000000002";
  const assessmentIkejaId = "50000000-0000-4000-8000-000000000001";
  const assessmentYabaId = "50000000-0000-4000-8000-000000000002";
  const yabaStationId = "60000000-0000-4000-8000-000000000002";

  const adminSecret = "NB2W45DFOIZA45DFNB2W45DFOIZA45DF";
  const psychSecret = "JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP";
  const lockoutSecret = "KRSXG5CTMVRXEZLUKRSXG5CTMVRXEZLU";

  const ikejaExitCode = "842910";
  const yabaExitCode = "731905";
  const devPass = "SecurityAudit#2026!";

  const idleSessionRawToken = "a".repeat(64);
  const absExpiredSessionRawToken = "b".repeat(64);

  beforeAll(async () => {
    tmpPersistRoot = fs.mkdtempSync(path.join(os.tmpdir(), "alethia-sec-int-"));
    const v3Dir = path.join(tmpPersistRoot, "v3");

    const proxy = await getPlatformProxy<Bindings>({
      configPath: path.join(API_ROOT, "wrangler.toml"),
      persist: { path: v3Dir },
      remoteBindings: false,
    });

    try {
      const db = proxy.env.DB;
      const migrationSql = fs.readFileSync(
        path.join(API_ROOT, "migrations/0001_init.sql"),
        "utf8"
      );
      for (const stmt of splitMigrationStatements(migrationSql)) {
        await db.prepare(stmt).run();
      }

      const nowMs = Date.now();
      const nowIso = new Date(nowMs).toISOString();
      const passHash = await scryptHash(devPass);
      const ikejaExitHash = await scryptHash(ikejaExitCode);
      const yabaExitHash = await scryptHash(yabaExitCode);
      const mfaKey = proxy.env.MFA_ENCRYPTION_KEY || "0".repeat(64);

      await db.batch([
        ...BASELINE_QUESTIONS.map((q) =>
          db
            .prepare(
              `INSERT INTO questions (
                id, slot_code, domain, question_type, direction, is_critical,
                critical_answer, pair_group, translations_json, active
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`
            )
            .bind(
              q.id,
              q.slotCode,
              q.domain,
              q.questionType,
              q.direction,
              q.isCritical ? 1 : 0,
              q.criticalAnswer,
              q.pairGroup,
              JSON.stringify(q.translations)
            )
        ),
        ...VOICE_PROMPTS.map((p) =>
          db
            .prepare(
              `INSERT INTO voice_prompts (id, translations_json, sort_order, active)
               VALUES (?, ?, ?, 1)`
            )
            .bind(p.id, JSON.stringify(p.translations), p.sortOrder)
        ),
        db
          .prepare(
            `INSERT INTO consent_versions (version, body_text, effective_from)
             VALUES (?, ?, ?)`
          )
          .bind(CURRENT_CONSENT_VERSION, CONSENT_NOTICE_TEXT, nowIso),
        db
          .prepare(
            `INSERT INTO agencies (id, name, code, service_type, state, is_active, created_at)
             VALUES (?, 'Lagos Command', 'NPF-LAG', 'Law Enforcement', 'Lagos', 1, ?)`
          )
          .bind(agencyAId, nowIso),
        db
          .prepare(
            `INSERT INTO agencies (id, name, code, service_type, state, is_active, created_at)
             VALUES (?, 'Ogun Command', 'NPF-OGN', 'Law Enforcement', 'Ogun', 1, ?)`
          )
          .bind(agencyBId, nowIso),
        db
          .prepare(
            `INSERT INTO centers (id, name, address, state, staff_exit_code_hash, is_active, created_at)
             VALUES (?, 'Ikeja CBT Centre', '14 Oba Akran, Ikeja', 'Lagos', ?, 1, ?)`
          )
          .bind(centerIkejaId, ikejaExitHash, nowIso),
        db
          .prepare(
            `INSERT INTO centers (id, name, address, state, staff_exit_code_hash, is_active, created_at)
             VALUES (?, 'Yaba CBT Centre', '38 Herbert Macaulay, Yaba', 'Lagos', ?, 1, ?)`
          )
          .bind(centerYabaId, yabaExitHash, nowIso),
        db
          .prepare(
            `INSERT INTO users (
              id, email, password_hash, role, clinician_type, name, agency_id, center_id,
              account_status, mfa_secret_enc, mfa_enabled, is_active, created_at, updated_at
            ) VALUES (?, 'admin@sec.ng', ?, 'admin', NULL, 'Admin Sec', NULL, NULL, 'active', ?, 1, 1, ?, ?)`
          )
          .bind(
            adminId,
            passHash,
            encryptMfaSecret(adminSecret, mfaKey),
            nowIso,
            nowIso
          ),
        db
          .prepare(
            `INSERT INTO users (
              id, email, password_hash, role, clinician_type, name, agency_id, center_id,
              account_status, mfa_enabled, is_active, created_at, updated_at
            ) VALUES (?, 'agency-a@sec.ng', ?, 'agency', NULL, 'Agency A', ?, NULL, 'active', 0, 1, ?, ?)`
          )
          .bind(agencyAUserId, passHash, agencyAId, nowIso, nowIso),
        db
          .prepare(
            `INSERT INTO users (
              id, email, password_hash, role, clinician_type, name, agency_id, center_id,
              account_status, mfa_enabled, is_active, created_at, updated_at
            ) VALUES (?, 'agency-b@sec.ng', ?, 'agency', NULL, 'Agency B', ?, NULL, 'active', 0, 1, ?, ?)`
          )
          .bind(agencyBUserId, passHash, agencyBId, nowIso, nowIso),
        db
          .prepare(
            `INSERT INTO users (
              id, email, password_hash, role, clinician_type, name, agency_id, center_id,
              account_status, mfa_enabled, is_active, created_at, updated_at
            ) VALUES (?, 'proctor-ikeja@sec.ng', ?, 'proctor', NULL, 'Proctor Ikeja', NULL, ?, 'active', 0, 1, ?, ?)`
          )
          .bind(proctorIkejaId, passHash, centerIkejaId, nowIso, nowIso),
        db
          .prepare(
            `INSERT INTO users (
              id, email, password_hash, role, clinician_type, name, agency_id, center_id,
              account_status, mfa_enabled, is_active, created_at, updated_at
            ) VALUES (?, 'proctor-yaba@sec.ng', ?, 'proctor', NULL, 'Proctor Yaba', NULL, ?, 'active', 0, 1, ?, ?)`
          )
          .bind(proctorYabaId, passHash, centerYabaId, nowIso, nowIso),
        db
          .prepare(
            `INSERT INTO users (
              id, email, password_hash, role, clinician_type, name, agency_id, center_id,
              license_number, licensing_body, licence_verified_at, licence_verified_by,
              account_status, mfa_secret_enc, mfa_enabled, is_active, created_at, updated_at
            ) VALUES (?, 'psych@sec.ng', ?, 'clinician', 'psychiatrist', 'Dr. Psych', NULL, NULL, 'MDCN/R/11111', 'MDCN', ?, ?, 'active', ?, 1, 1, ?, ?)`
          )
          .bind(
            psychId,
            passHash,
            nowIso,
            adminId,
            encryptMfaSecret(psychSecret, mfaKey),
            nowIso,
            nowIso
          ),
        db
          .prepare(
            `INSERT INTO users (
              id, email, password_hash, role, clinician_type, name, agency_id, center_id,
              license_number, licensing_body, licence_verified_at, licence_verified_by,
              account_status, mfa_secret_enc, mfa_enabled, is_active, created_at, updated_at
            ) VALUES (?, 'nomfa-clinician@sec.ng', ?, 'clinician', 'psychologist', 'Dr. NoMFA', NULL, NULL, 'NACCP/R/22222', 'NACCP', ?, ?, 'active', NULL, 0, 1, ?, ?)`
          )
          .bind(noMfaClinicianId, passHash, nowIso, adminId, nowIso, nowIso),
        db
          .prepare(
            `INSERT INTO users (
              id, email, password_hash, role, clinician_type, name, agency_id, center_id,
              license_number, licensing_body, licence_verified_at, licence_verified_by,
              account_status, mfa_secret_enc, mfa_enabled, is_active, created_at, updated_at
            ) VALUES (?, 'mfa-lockout@sec.ng', ?, 'clinician', 'psychiatrist', 'Dr. Lockout', NULL, NULL, 'MDCN/R/33333', 'MDCN', ?, ?, 'active', ?, 1, 1, ?, ?)`
          )
          .bind(
            mfaLockoutUserId,
            passHash,
            nowIso,
            adminId,
            encryptMfaSecret(lockoutSecret, mfaKey),
            nowIso,
            nowIso
          ),
        db
          .prepare(
            `INSERT INTO officers (
              id, agency_id, full_name, service_number, rank, assignment_track, firearm_authorized, created_at, updated_at
            ) VALUES (?, ?, 'Officer Alpha', 'NPF/2026/A001', 'Inspector', 'field', 1, ?, ?)`
          )
          .bind(officerAId, agencyAId, nowIso, nowIso),
        db
          .prepare(
            `INSERT INTO officers (
              id, agency_id, full_name, service_number, rank, assignment_track, firearm_authorized, created_at, updated_at
            ) VALUES (?, ?, 'Officer Beta', 'NPF/2026/B001', 'Sergeant', 'field', 1, ?, ?)`
          )
          .bind(officerBId, agencyBId, nowIso, nowIso),
        db
          .prepare(
            `INSERT INTO workstations (
              id, center_id, label, registration_token_hash, registered_by_user_id, registered_at, last_used_at, revoked_at, created_at
            ) VALUES (?, ?, 'WS-YABA-01', ?, ?, ?, ?, NULL, ?)`
          )
          .bind(
            yabaStationId,
            centerYabaId,
            sha256Hex("yaba-ws-token-seed"),
            proctorYabaId,
            nowIso,
            nowIso,
            nowIso
          ),
        db
          .prepare(
            `INSERT INTO assessments (
              id, officer_id, center_id, assessment_type, language, scheduled_for,
              status, alert_code, alert_text, alert_created_at, created_at
            ) VALUES (?, ?, ?, 'initial', 'en', ?, 'scheduled', NULL, NULL, NULL, ?)`
          )
          .bind(assessmentIkejaId, officerAId, centerIkejaId, nowIso, nowIso),
        db
          .prepare(
            `INSERT INTO assessments (
              id, officer_id, center_id, assessment_type, language, scheduled_for,
              status, alert_code, alert_text, alert_created_at, created_at
            ) VALUES (?, ?, ?, 'initial', 'en', ?, 'scheduled', 'CAM-02', 'Camera disconnected', ?, ?)`
          )
          .bind(assessmentYabaId, officerBId, centerYabaId, nowIso, nowIso, nowIso),
        // Idle-expired session (last_active_at = 31 minutes ago, expires_at = 11h in future)
        db
          .prepare(
            `INSERT INTO sessions (
              token_hash, user_id, mfa_verified, ip_hash, user_agent, last_active_at, expires_at, created_at
            ) VALUES (?, ?, 1, 'iphash', 'bun-test', ?, ?, ?)`
          )
          .bind(
            sha256Hex(idleSessionRawToken),
            agencyAUserId,
            new Date(nowMs - 31 * 60_000).toISOString(),
            new Date(nowMs + 11 * 60 * 60_000).toISOString(),
            new Date(nowMs - 60 * 60_000).toISOString()
          ),
        // 12h absolute-expired session (expires_at = 1 minute ago, last_active_at = now)
        db
          .prepare(
            `INSERT INTO sessions (
              token_hash, user_id, mfa_verified, ip_hash, user_agent, last_active_at, expires_at, created_at
            ) VALUES (?, ?, 1, 'iphash', 'bun-test', ?, ?, ?)`
          )
          .bind(
            sha256Hex(absExpiredSessionRawToken),
            agencyAUserId,
            nowIso,
            new Date(nowMs - 60_000).toISOString(),
            new Date(nowMs - 12 * 60 * 60_000 - 60_000).toISOString()
          ),
      ]);
    } finally {
      await proxy.dispose();
    }

    const port = await getFreePort();
    baseUrl = `http://127.0.0.1:${port}`;
    const wranglerBin = path.join(API_ROOT, "node_modules/.bin/wrangler");
    wranglerProc = Bun.spawn(
      [
        wranglerBin,
        "dev",
        "--local",
        "--ip",
        "127.0.0.1",
        "--port",
        String(port),
        "--persist-to",
        tmpPersistRoot,
      ],
      {
        cwd: API_ROOT,
        stdout: "ignore",
        stderr: "pipe",
      }
    );

    const deadline = Date.now() + 25_000;
    let ready = false;
    while (Date.now() < deadline) {
      try {
        const res = await fetch(`${baseUrl}/api/health`);
        if (res.status === 200) {
          ready = true;
          break;
        }
      } catch {
        // Retry until ready
      }
      await Bun.sleep(250);
    }
    if (!ready) {
      throw new Error("wrangler dev failed to become ready in time");
    }
  }, 45_000);

  afterAll(async () => {
    if (wranglerProc) {
      wranglerProc.kill();
      await wranglerProc.exited.catch(() => undefined);
    }
    if (tmpPersistRoot) {
      fs.rmSync(tmpPersistRoot, { recursive: true, force: true });
    }
  });

  async function api(
    urlPath: string,
    opts: {
      method?: string;
      headers?: Record<string, string>;
      body?: BodyInit | null;
      cookie?: string;
      ip?: string;
    } = {}
  ): Promise<Response> {
    const headers = new Headers(opts.headers);
    const method = opts.method ?? "GET";
    if (method !== "GET" && method !== "HEAD" && !headers.has("Origin")) {
      headers.set("Origin", ORIGIN);
    }
    if (opts.cookie) {
      headers.set("Cookie", opts.cookie);
    }
    if (opts.ip) {
      headers.set("CF-Connecting-IP", opts.ip);
    }
    return fetch(`${baseUrl}${urlPath}`, {
      method,
      headers,
      body: opts.body,
    });
  }

  async function loginAs(
    email: string,
    secretBase32?: string,
    ip = "198.51.100.1"
  ): Promise<string> {
    const res = await api("/api/auth/login", {
      method: "POST",
      ip,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password: devPass }),
    });
    expect(res.status).toBe(200);
    const sessionToken = extractCookies(res).alethia_session;
    expect(sessionToken).toBeDefined();
    const cookieHeader = `alethia_session=${sessionToken}`;

    if (secretBase32) {
      const mfaRes = await api("/api/auth/mfa/verify", {
        method: "POST",
        ip,
        cookie: cookieHeader,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: totpCode(secretBase32, email) }),
      });
      expect(mfaRes.status).toBe(200);
    }

    return cookieHeader;
  }

  test("default-deny returns 401 on EVERY protected staff and station endpoint", async () => {
    const staffProtected: Array<{ method: string; path: string }> = [
      { method: "GET", path: "/api/auth/me" },
      { method: "POST", path: "/api/auth/mfa/verify" },
      { method: "POST", path: "/api/auth/mfa/recovery" },
      { method: "POST", path: "/api/auth/mfa/setup" },
      { method: "POST", path: "/api/auth/mfa/confirm" },
      { method: "GET", path: "/api/agency/overview" },
      { method: "GET", path: "/api/agency/officers" },
      { method: "POST", path: "/api/agency/officers" },
      { method: "PATCH", path: `/api/agency/officers/${officerAId}` },
      { method: "POST", path: "/api/agency/officers/import" },
      { method: "GET", path: "/api/agency/centers" },
      { method: "GET", path: `/api/agency/centers/${centerIkejaId}/slots?date=2026-12-03` },
      { method: "GET", path: "/api/agency/assessments" },
      { method: "POST", path: "/api/agency/assessments" },
      { method: "GET", path: "/api/proctor/dashboard" },
      { method: "POST", path: "/api/proctor/check-in" },
      { method: "POST", path: "/api/proctor/regenerate-pin" },
      { method: "POST", path: "/api/proctor/register-station" },
      { method: "POST", path: "/api/proctor/revoke-station" },
      { method: "POST", path: "/api/proctor/resolve-alert" },
      { method: "GET", path: "/api/clinical/queue" },
      { method: "GET", path: "/api/clinical/completed" },
      { method: "GET", path: `/api/clinical/cases/${assessmentIkejaId}` },
      { method: "POST", path: `/api/clinical/cases/${assessmentIkejaId}/draft` },
      { method: "POST", path: `/api/clinical/cases/${assessmentIkejaId}/sign` },
      { method: "GET", path: "/api/files/photos/00000000-0000-4000-8000-000000000000.jpg" },
      { method: "GET", path: "/api/files/voice/00000000-0000-4000-8000-000000000000.webm" },
      { method: "GET", path: "/api/files/videos/00000000-0000-4000-8000-000000000000.webm" },
      { method: "GET", path: "/api/files/certificates/00000000-0000-4000-8000-000000000000.pdf" },
      { method: "GET", path: "/api/admin/directory" },
      { method: "POST", path: "/api/admin/invites" },
      { method: "PATCH", path: `/api/admin/users/${agencyAUserId}` },
      { method: "PATCH", path: `/api/admin/centers/${centerIkejaId}` },
      { method: "POST", path: "/api/admin/certificates/ALT-2026-0000000000000000/revoke" },
      { method: "GET", path: "/api/admin/audit" },
      { method: "GET", path: "/api/admin/audit/verify" },
      // Station endpoints without station cookie
      { method: "GET", path: "/api/station/status" },
      { method: "POST", path: "/api/station/unlock-pin" },
      { method: "POST", path: "/api/station/language" },
      { method: "POST", path: "/api/station/consent" },
      { method: "POST", path: "/api/station/hardware-alert" },
      { method: "POST", path: "/api/station/not-me" },
      { method: "POST", path: "/api/station/photo" },
      { method: "POST", path: "/api/station/start" },
      { method: "POST", path: "/api/station/answer" },
      { method: "POST", path: "/api/station/voice" },
      { method: "POST", path: "/api/station/video" },
      { method: "POST", path: "/api/station/submit" },
    ];

    for (const ep of staffProtected) {
      const res = await api(ep.path, {
        method: ep.method,
        headers: ep.method !== "GET" ? { "Content-Type": "application/json" } : {},
        body: ep.method !== "GET" ? "{}" : null,
      });
      expect(res.status).toBe(401);
      expect(res.headers.get("X-Frame-Options")).toBe("DENY");
      expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
      expect(res.headers.get("X-Request-Id")).toBeTruthy();
    }
  });

  test("30-min idle session returns 401 SESSION_IDLE_EXPIRED and 12h cap returns 401 SESSION_EXPIRED", async () => {
    const idleRes = await api("/api/agency/overview", {
      cookie: `alethia_session=${idleSessionRawToken}`,
    });
    expect(idleRes.status).toBe(401);
    const idleJson = (await idleRes.json()) as { code?: string };
    expect(idleJson.code).toBe("SESSION_IDLE_EXPIRED");
    // Reuse after deletion also returns 401
    expect(
      (
        await api("/api/auth/me", {
          cookie: `alethia_session=${idleSessionRawToken}`,
        })
      ).status
    ).toBe(401);

    const expiredRes = await api("/api/agency/overview", {
      cookie: `alethia_session=${absExpiredSessionRawToken}`,
    });
    expect(expiredRes.status).toBe(401);
    const expiredJson = (await expiredRes.json()) as { code?: string };
    expect(expiredJson.code).toBe("SESSION_EXPIRED");
  });

  test("MFA is enforced for clinicians and admins, and pre-MFA sessions cannot overwrite existing MFA via /mfa/setup or /mfa/confirm", async () => {
    // Clinician without MFA enrolled is blocked from clinical endpoints with MFA_SETUP_REQUIRED
    const noMfaCookie = await loginAs("nomfa-clinician@sec.ng", undefined, "198.51.100.2");
    const blockedNoMfa = await api("/api/clinical/queue", { cookie: noMfaCookie });
    expect(blockedNoMfa.status).toBe(403);
    expect(((await blockedNoMfa.json()) as { code?: string }).code).toBe(
      "MFA_SETUP_REQUIRED"
    );

    // Psychiatrist with MFA enrolled logs in WITHOUT verifying TOTP (pre-MFA session)
    const preMfaLogin = await api("/api/auth/login", {
      method: "POST",
      ip: "198.51.100.3",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "psych@sec.ng", password: devPass }),
    });
    expect(preMfaLogin.status).toBe(200);
    const preMfaCookie = `alethia_session=${extractCookies(preMfaLogin).alethia_session}`;

    // Protected route blocked with MFA_REQUIRED
    const blockedClinical = await api("/api/clinical/queue", {
      cookie: preMfaCookie,
    });
    expect(blockedClinical.status).toBe(403);
    expect(((await blockedClinical.json()) as { code?: string }).code).toBe(
      "MFA_REQUIRED"
    );

    // Pre-MFA session MUST be blocked from overwriting MFA via /mfa/setup and /mfa/confirm!
    const hijackSetup = await api("/api/auth/mfa/setup", {
      method: "POST",
      cookie: preMfaCookie,
    });
    expect(hijackSetup.status).toBe(403);
    expect(((await hijackSetup.json()) as { code?: string }).code).toBe(
      "MFA_REQUIRED"
    );

    const attackerSecret = new OTPAuth.Secret({ size: 20 }).base32;
    const hijackConfirm = await api("/api/auth/mfa/confirm", {
      method: "POST",
      cookie: preMfaCookie,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        secret: attackerSecret,
        code: totpCode(attackerSecret, "psych@sec.ng"),
      }),
    });
    expect(hijackConfirm.status).toBe(403);
    expect(((await hijackConfirm.json()) as { code?: string }).code).toBe(
      "MFA_REQUIRED"
    );

    // Same for admin
    const preMfaAdmin = await api("/api/auth/login", {
      method: "POST",
      ip: "198.51.100.4",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "admin@sec.ng", password: devPass }),
    });
    const preMfaAdminCookie = `alethia_session=${extractCookies(preMfaAdmin).alethia_session}`;
    expect(
      (await api("/api/admin/directory", { cookie: preMfaAdminCookie })).status
    ).toBe(403);
    expect(
      (
        await api("/api/auth/mfa/setup", {
          method: "POST",
          cookie: preMfaAdminCookie,
        })
      ).status
    ).toBe(403);
  });

  test("cross-agency IDOR and cross-centre IDOR are blocked with 403", async () => {
    const agencyACookie = await loginAs("agency-a@sec.ng", undefined, "198.51.100.5");
    const agencyBCookie = await loginAs("agency-b@sec.ng", undefined, "198.51.100.6");
    const proctorIkejaCookie = await loginAs(
      "proctor-ikeja@sec.ng",
      undefined,
      "198.51.100.7"
    );

    // Cross-agency: Agency B cannot patch Agency A's officer or book assessment for Agency A's officer
    expect(
      (
        await api(`/api/agency/officers/${officerAId}`, {
          method: "PATCH",
          cookie: agencyBCookie,
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ rank: "DCP" }),
        })
      ).status
    ).toBe(403);

    expect(
      (
        await api("/api/agency/assessments", {
          method: "POST",
          cookie: agencyBCookie,
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            officerId: officerAId,
            centerId: centerIkejaId,
            scheduledFor: new Date().toISOString(),
            assessmentType: "initial",
          }),
        })
      ).status
    ).toBe(403);

    // Agency A cannot access non-agency portals
    expect(
      (await api("/api/proctor/dashboard", { cookie: agencyACookie })).status
    ).toBe(403);
    expect(
      (await api("/api/clinical/queue", { cookie: agencyACookie })).status
    ).toBe(403);
    expect(
      (await api("/api/admin/directory", { cookie: agencyACookie })).status
    ).toBe(403);

    // Cross-centre: Ikeja proctor cannot check-in, resolve alerts, or revoke workstations in Yaba!
    expect(
      (
        await api("/api/proctor/check-in", {
          method: "POST",
          cookie: proctorIkejaCookie,
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ assessmentId: assessmentYabaId }),
        })
      ).status
    ).toBe(403);

    expect(
      (
        await api("/api/proctor/resolve-alert", {
          method: "POST",
          cookie: proctorIkejaCookie,
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            assessmentId: assessmentYabaId,
            notes: "Cross-centre resolve attempt",
          }),
        })
      ).status
    ).toBe(403);

    expect(
      (
        await api("/api/proctor/revoke-station", {
          method: "POST",
          cookie: proctorIkejaCookie,
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ workstationId: yabaStationId }),
        })
      ).status
    ).toBe(403);

    // Ikeja proctor dashboard only shows Ikeja assessments (never Yaba!)
    const ikejaDash = await api("/api/proctor/dashboard?view=today", {
      cookie: proctorIkejaCookie,
    });
    expect(ikejaDash.status).toBe(200);
    const dashJson = (await ikejaDash.json()) as {
      queue: Array<{ assessmentId: string }>;
      alerts: Array<{ assessmentId: string }>;
    };
    expect(
      dashJson.queue.some((q) => q.assessmentId === assessmentIkejaId)
    ).toBe(true);
    expect(
      dashJson.queue.some((q) => q.assessmentId === assessmentYabaId)
    ).toBe(false);
    expect(
      dashJson.alerts.some((a) => a.assessmentId === assessmentYabaId)
    ).toBe(false);
  });

  test("register-station immediately invalidates proctor alethia_session and magic-byte spoofing + photo lock are enforced", async () => {
    const proctorCookie = await loginAs(
      "proctor-ikeja@sec.ng",
      undefined,
      "198.51.100.8"
    );

    const regRes = await api("/api/proctor/register-station", {
      method: "POST",
      cookie: proctorCookie,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ label: "WS-01" }),
    });
    expect(regRes.status).toBe(200);

    const setCookies = getSetCookieHeaders(regRes);
    const stationLine = setCookies.find((h) => h.startsWith("alethia_station="));
    const clearedSessionLine = setCookies.find((h) =>
      h.startsWith("alethia_session=")
    );
    expect(stationLine).toBeDefined();
    expect(stationLine?.toLowerCase()).toContain("httponly");
    expect(stationLine?.toLowerCase()).toContain("samesite=strict");
    expect(clearedSessionLine).toBeDefined();
    expect(clearedSessionLine).toContain("Max-Age=0");

    // Reusing invalidated proctor cookie MUST return 401 immediately
    const reuseRes = await api("/api/proctor/dashboard", {
      cookie: proctorCookie,
    });
    expect(reuseRes.status).toBe(401);

    const stationCookie = `alethia_station=${extractCookies(regRes).alethia_station}`;

    // Re-login proctor and check in Ikeja assessment
    const proctorCookie2 = await loginAs(
      "proctor-ikeja@sec.ng",
      undefined,
      "198.51.100.8"
    );
    const checkInRes = await api("/api/proctor/check-in", {
      method: "POST",
      cookie: proctorCookie2,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ assessmentId: assessmentIkejaId }),
    });
    expect(checkInRes.status).toBe(200);
    const { pin } = (await checkInRes.json()) as { pin: string };

    const unlockRes = await api("/api/station/unlock-pin", {
      method: "POST",
      cookie: stationCookie,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pin }),
    });
    expect(unlockRes.status).toBe(200);
    const { unlockToken } = (await unlockRes.json()) as { unlockToken: string };

    // Magic-byte spoofing on /photo (SVG & EXE disguised as image/jpeg) -> 400
    const badPhoto = new FormData();
    badPhoto.append(
      "file",
      new Blob(["<svg onload=alert(1)></svg>"], { type: "image/jpeg" }),
      "fake.jpg"
    );
    expect(
      (
        await api("/api/station/photo", {
          method: "POST",
          cookie: stationCookie,
          headers: { "X-Station-Unlock": unlockToken },
          body: badPhoto,
        })
      ).status
    ).toBe(400);

    // Valid JPEG + consent + start
    const goodPhoto = new FormData();
    goodPhoto.append(
      "file",
      new Blob([MINIMAL_JPEG], { type: "image/jpeg" }),
      "photo.jpg"
    );
    expect(
      (
        await api("/api/station/photo", {
          method: "POST",
          cookie: stationCookie,
          headers: { "X-Station-Unlock": unlockToken },
          body: goodPhoto,
        })
      ).status
    ).toBe(200);

    expect(
      (
        await api("/api/station/consent", {
          method: "POST",
          cookie: stationCookie,
          headers: {
            "Content-Type": "application/json",
            "X-Station-Unlock": unlockToken,
          },
          body: JSON.stringify({
            consentVersion: CURRENT_CONSENT_VERSION,
            language: "en",
          }),
        })
      ).status
    ).toBe(200);

    expect(
      (
        await api("/api/station/start", {
          method: "POST",
          cookie: stationCookie,
          headers: { "X-Station-Unlock": unlockToken },
        })
      ).status
    ).toBe(200);

    // Photo MUST be locked once start transitions to in_progress -> 409!
    const retakeAfterStart = new FormData();
    retakeAfterStart.append(
      "file",
      new Blob([MINIMAL_JPEG], { type: "image/jpeg" }),
      "photo2.jpg"
    );
    expect(
      (
        await api("/api/station/photo", {
          method: "POST",
          cookie: stationCookie,
          headers: { "X-Station-Unlock": unlockToken },
          body: retakeAfterStart,
        })
      ).status
    ).toBe(409);

    // Magic-byte spoofing on /voice (JPEG disguised as audio/webm) -> 400
    const badVoice = new FormData();
    badVoice.append("promptId", "1");
    badVoice.append(
      "file",
      new Blob([MINIMAL_JPEG], { type: "audio/webm" }),
      "spoof.webm"
    );
    expect(
      (
        await api("/api/station/voice", {
          method: "POST",
          cookie: stationCookie,
          headers: { "X-Station-Unlock": unlockToken },
          body: badVoice,
        })
      ).status
    ).toBe(400);

    // Magic-byte spoofing on /video (HTML/script disguised as video/webm) -> 400
    const badVideo = new FormData();
    badVideo.append(
      "file",
      new Blob(["<html><script>alert(1)</script></html>"], {
        type: "video/webm",
      }),
      "spoof.webm"
    );
    expect(
      (
        await api("/api/station/video", {
          method: "POST",
          cookie: stationCookie,
          headers: { "X-Station-Unlock": unlockToken },
          body: badVideo,
        })
      ).status
    ).toBe(400);

    // Valid WebM video succeeds
    const goodVideo = new FormData();
    goodVideo.append("durationSec", "60");
    goodVideo.append(
      "file",
      new Blob([MINIMAL_WEBM], { type: "video/webm" }),
      "session.webm"
    );
    expect(
      (
        await api("/api/station/video", {
          method: "POST",
          cookie: stationCookie,
          headers: { "X-Station-Unlock": unlockToken },
          body: goodVideo,
        })
      ).status
    ).toBe(200);
  });

  test("RateLimiterDO enforces 429 lockouts across LOGIN_IP, LOGIN_EMAIL, MFA_USER, VERIFY_IP, PIN_STATION, STAFF_EXIT, TELEMETRY_IP", async () => {
    // 1. LOGIN_EMAIL (5 failures -> 6th returns 429)
    for (let i = 0; i < 5; i++) {
      const res = await api("/api/auth/login", {
        method: "POST",
        ip: `198.51.101.${i + 1}`,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: "email-lock-target@sec.ng",
          password: "WrongPassword#1",
        }),
      });
      expect(res.status).toBe(401);
    }
    const emailLocked = await api("/api/auth/login", {
      method: "POST",
      ip: "198.51.101.99",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "email-lock-target@sec.ng",
        password: "WrongPassword#1",
      }),
    });
    expect(emailLocked.status).toBe(429);
    expect(emailLocked.headers.get("Retry-After")).toBeTruthy();

    // 2. LOGIN_IP (20 attempts from same IP -> 21st returns 429)
    const loginIp = "198.51.102.50";
    for (let i = 0; i < 20; i++) {
      const res = await api("/api/auth/login", {
        method: "POST",
        ip: loginIp,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: `ip-flood-${i}@sec.ng`,
          password: "WrongPassword#1",
        }),
      });
      expect(res.status).toBe(401);
    }
    const loginIpLocked = await api("/api/auth/login", {
      method: "POST",
      ip: loginIp,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "ip-flood-21@sec.ng",
        password: "WrongPassword#1",
      }),
    });
    expect(loginIpLocked.status).toBe(429);

    // 3. MFA_USER (5 failures -> 6th returns 429)
    const mfaLoginRes = await api("/api/auth/login", {
      method: "POST",
      ip: "198.51.103.1",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "mfa-lockout@sec.ng", password: devPass }),
    });
    expect(mfaLoginRes.status).toBe(200);
    const mfaCookie = `alethia_session=${extractCookies(mfaLoginRes).alethia_session}`;
    for (let i = 0; i < 5; i++) {
      const res = await api("/api/auth/mfa/verify", {
        method: "POST",
        ip: "198.51.103.1",
        cookie: mfaCookie,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: "000000" }),
      });
      expect(res.status).toBe(401);
    }
    const mfaLocked = await api("/api/auth/mfa/verify", {
      method: "POST",
      ip: "198.51.103.1",
      cookie: mfaCookie,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code: "000000" }),
    });
    expect(mfaLocked.status).toBe(429);

    // 4. VERIFY_IP (30 requests -> 31st returns 429)
    const verifyIp = "198.51.104.50";
    for (let i = 0; i < 30; i++) {
      const res = await api("/api/verify/ALT-2026-0000000000000000", {
        ip: verifyIp,
      });
      expect(res.status).toBe(200);
    }
    expect(
      (
        await api("/api/verify/ALT-2026-0000000000000000", {
          ip: verifyIp,
        })
      ).status
    ).toBe(429);

    // 5. PIN_STATION (5 failures on dedicated station -> 6th returns 429)
    const proctorLockCookie = await loginAs(
      "proctor-ikeja@sec.ng",
      undefined,
      "198.51.105.1"
    );
    const lockWsRes = await api("/api/proctor/register-station", {
      method: "POST",
      ip: "198.51.105.1",
      cookie: proctorLockCookie,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ label: "WS-LOCK" }),
    });
    expect(lockWsRes.status).toBe(200);
    const lockStationCookie = `alethia_station=${extractCookies(lockWsRes).alethia_station}`;

    for (let i = 0; i < 5; i++) {
      const res = await api("/api/station/unlock-pin", {
        method: "POST",
        ip: "198.51.105.2",
        cookie: lockStationCookie,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pin: "000000" }),
      });
      expect(res.status).toBe(401);
    }
    expect(
      (
        await api("/api/station/unlock-pin", {
          method: "POST",
          ip: "198.51.105.2",
          cookie: lockStationCookie,
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ pin: "000000" }),
        })
      ).status
    ).toBe(429);

    // 6. STAFF_EXIT (5 failures on dedicated station -> 6th returns 429)
    for (let i = 0; i < 5; i++) {
      const res = await api("/api/station/staff-exit", {
        method: "POST",
        ip: "198.51.105.2",
        cookie: lockStationCookie,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: "000000" }),
      });
      expect(res.status).toBe(401);
    }
    expect(
      (
        await api("/api/station/staff-exit", {
          method: "POST",
          ip: "198.51.105.2",
          cookie: lockStationCookie,
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ code: "000000" }),
        })
      ).status
    ).toBe(429);

    // 7. TELEMETRY_IP (60 requests -> 61st returns 429)
    const telemetryIp = "198.51.106.50";
    for (let i = 0; i < 60; i++) {
      const res = await api("/api/telemetry/ingest", {
        method: "POST",
        ip: telemetryIp,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          items: [{ kind: "event", eventName: "ping", statusCode: 200 }],
        }),
      });
      expect(res.status).toBe(202);
    }
    expect(
      (
        await api("/api/telemetry/ingest", {
          method: "POST",
          ip: telemetryIp,
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            items: [{ kind: "event", eventName: "ping", statusCode: 200 }],
          }),
        })
      ).status
    ).toBe(429);
  }, 30_000);

  test("SQLite audit_logs immutability triggers block UPDATE & DELETE and hash-chain verification passes", async () => {
    const adminCookie = await loginAs("admin@sec.ng", adminSecret, "198.51.107.1");
    const verifyRes = await api("/api/admin/audit/verify", {
      cookie: adminCookie,
    });
    expect(verifyRes.status).toBe(200);
    const chain = (await verifyRes.json()) as {
      valid: boolean;
      checkedCount: number;
      brokenAtSeq: number | null;
      latestHash: string | null;
    };
    expect(chain.valid).toBe(true);
    expect(chain.checkedCount).toBeGreaterThan(3);
    expect(chain.brokenAtSeq).toBeNull();
    expect(chain.latestHash).toMatch(/^[0-9a-f]{64}$/);

    const proxy = await getPlatformProxy<Bindings>({
      configPath: path.join(API_ROOT, "wrangler.toml"),
      persist: { path: path.join(tmpPersistRoot, "v3") },
      remoteBindings: false,
    });
    try {
      await expect(
        proxy.env.DB.prepare("UPDATE audit_logs SET action = 'tampered'").run()
      ).rejects.toThrow(/append-only/);
      await expect(
        proxy.env.DB.prepare("DELETE FROM audit_logs").run()
      ).rejects.toThrow(/append-only/);

      const auditRepo = new AuditRepository(proxy.env.DB);
      const directVerify = await auditRepo.verifyChain();
      expect(directVerify.valid).toBe(true);
    } finally {
      await proxy.dispose();
    }
  });

  test("seed.ts fails closed when ENVIRONMENT === 'production'", async () => {
    const proc = Bun.spawn(["bun", "run", "src/db/seed.ts"], {
      cwd: API_ROOT,
      env: { ...process.env, ENVIRONMENT: "production" },
      stdout: "pipe",
      stderr: "pipe",
    });
    const exitCode = await proc.exited;
    const stderr = await new Response(proc.stderr).text();
    expect(exitCode).not.toBe(0);
    expect(stderr).toContain("Refusing to seed demo data");
  });
});
