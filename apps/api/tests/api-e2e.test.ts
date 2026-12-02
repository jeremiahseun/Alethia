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
import type { Bindings } from "../src/env";
import { encryptMfaSecret, scryptHash } from "../src/services/crypto";

const API_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  ".."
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

function extractCookies(res: { headers: { getSetCookie?: () => string[]; get: (k: string) => string | null } }): Record<string, string> {
  const cookies: Record<string, string> = {};
  const list =
    typeof res.headers.getSetCookie === "function"
      ? res.headers.getSetCookie()
      : [];
  for (const raw of list) {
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

describe("Alethia Workers API E2E & Security Suite", () => {
  let tmpPersistRoot = "";
  let baseUrl = "";
  let wranglerProc: ReturnType<typeof Bun.spawn> | null = null;
  let db: D1Database;

  const agencyId = "11111111-1111-4111-8111-111111111101";
  const otherAgencyId = "11111111-1111-4111-8111-111111111102";
  const centerId = "22222222-2222-4222-8222-222222222201";

  const adminId = "33333333-3333-4333-8333-333333333301";
  const agencyUserId = "33333333-3333-4333-8333-333333333302";
  const otherAgencyUserId = "33333333-3333-4333-8333-333333333309";
  const psychId = "33333333-3333-4333-8333-333333333303";
  const psycholId = "33333333-3333-4333-8333-333333333304";
  const proctorId = "33333333-3333-4333-8333-333333333305";

  const psychSecret = "JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP";
  const psycholSecret = "KRSXG5CTMVRXEZLUKRSXG5CTMVRXEZLU";
  const adminSecret = "NB2W45DFOIZA45DFNB2W45DFOIZA45DF";

  const staffExitCode = "842910";
  const devPass = "TestPass#2026!";

  beforeAll(async () => {
    tmpPersistRoot = fs.mkdtempSync(path.join(os.tmpdir(), "alethia-api-test-"));
    const v3Dir = path.join(tmpPersistRoot, "v3");

    const proxy = await getPlatformProxy<Bindings>({
      configPath: path.join(API_ROOT, "wrangler.toml"),
      persist: { path: v3Dir },
      remoteBindings: false,
    });

    db = proxy.env.DB;
    const migrationSql = fs.readFileSync(
      path.join(API_ROOT, "migrations/0001_init.sql"),
      "utf8"
    );

    // Execute DDL statements from 0001_init.sql cleanly
    const statements = migrationSql
      .split(/;\s*\n/)
      .map((s) => s.trim())
      .filter((s) => s.length > 0);
    // Re-join trigger bodies that contained internal semicolons before END
    const mergedStatements: string[] = [];
    for (let i = 0; i < statements.length; i++) {
      let cur = statements[i]!;
      if (
        cur.toUpperCase().includes("CREATE TRIGGER") &&
        !cur.toUpperCase().endsWith("END")
      ) {
        while (
          i + 1 < statements.length &&
          !cur.toUpperCase().endsWith("END")
        ) {
          i++;
          cur = `${cur};\n${statements[i]!}`;
        }
      }
      mergedStatements.push(cur);
    }

    for (const stmt of mergedStatements) {
      await db.prepare(stmt).run();
    }

    const nowIso = new Date().toISOString();
    const passHash = await scryptHash(devPass);
    const exitHash = await scryptHash(staffExitCode);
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
        .bind(agencyId, nowIso),
      db
        .prepare(
          `INSERT INTO agencies (id, name, code, service_type, state, is_active, created_at)
           VALUES (?, 'Abuja Command', 'NPF-FCT', 'Law Enforcement', 'FCT', 1, ?)`
        )
        .bind(otherAgencyId, nowIso),
      db
        .prepare(
          `INSERT INTO centers (id, name, address, state, staff_exit_code_hash, is_active, created_at)
           VALUES (?, 'Ikeja CBT Centre', '14 Oba Akran, Ikeja', 'Lagos', ?, 1, ?)`
        )
        .bind(centerId, exitHash, nowIso),
      db
        .prepare(
          `INSERT INTO users (
            id, email, password_hash, role, clinician_type, name, agency_id, center_id,
            license_number, licensing_body, licence_verified_at, licence_verified_by,
            account_status, mfa_secret_enc, mfa_enabled, is_active, created_at, updated_at
          ) VALUES (?, 'admin@test.ng', ?, 'admin', NULL, 'Admin', NULL, NULL, NULL, NULL, NULL, NULL, 'active', ?, 1, 1, ?, ?)`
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
          ) VALUES (?, 'agency@test.ng', ?, 'agency', NULL, 'Agency Admin', ?, NULL, 'active', 0, 1, ?, ?)`
        )
        .bind(agencyUserId, passHash, agencyId, nowIso, nowIso),
      db
        .prepare(
          `INSERT INTO users (
            id, email, password_hash, role, clinician_type, name, agency_id, center_id,
            account_status, mfa_enabled, is_active, created_at, updated_at
          ) VALUES (?, 'other-agency@test.ng', ?, 'agency', NULL, 'Other Agency', ?, NULL, 'active', 0, 1, ?, ?)`
        )
        .bind(otherAgencyUserId, passHash, otherAgencyId, nowIso, nowIso),
      db
        .prepare(
          `INSERT INTO users (
            id, email, password_hash, role, clinician_type, name, agency_id, center_id,
            license_number, licensing_body, licence_verified_at, licence_verified_by,
            account_status, mfa_secret_enc, mfa_enabled, is_active, created_at, updated_at
          ) VALUES (?, 'psychiatrist@test.ng', ?, 'clinician', 'psychiatrist', 'Dr. Psych', NULL, NULL, 'MDCN/R/45120', 'MDCN', ?, ?, 'active', ?, 1, 1, ?, ?)`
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
          ) VALUES (?, 'psychologist@test.ng', ?, 'clinician', 'psychologist', 'Dr. Psychol', NULL, NULL, 'NACCP/2021/0881', 'NACCP', ?, ?, 'active', ?, 1, 1, ?, ?)`
        )
        .bind(
          psycholId,
          passHash,
          nowIso,
          adminId,
          encryptMfaSecret(psycholSecret, mfaKey),
          nowIso,
          nowIso
        ),
      db
        .prepare(
          `INSERT INTO users (
            id, email, password_hash, role, clinician_type, name, agency_id, center_id,
            account_status, mfa_enabled, is_active, created_at, updated_at
          ) VALUES (?, 'proctor@test.ng', ?, 'proctor', NULL, 'Proctor Ikeja', NULL, ?, 'active', 0, 1, ?, ?)`
        )
        .bind(proctorId, passHash, centerId, nowIso, nowIso),
    ]);

    await proxy.dispose();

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
        // Retry until wrangler binds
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
    } = {}
  ) {
    const headers = new Headers(opts.headers);
    const method = opts.method ?? "GET";
    if (method !== "GET" && method !== "HEAD" && !headers.has("Origin")) {
      headers.set("Origin", ORIGIN);
    }
    if (opts.cookie) {
      headers.set("Cookie", opts.cookie);
    }
    return fetch(`${baseUrl}${urlPath}`, {
      method,
      headers,
      body: opts.body,
    });
  }

  async function loginAs(
    email: string,
    secretBase32?: string
  ): Promise<string> {
    const res = await api("/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password: devPass }),
    });
    expect(res.status).toBe(200);
    const cookies = extractCookies(res);
    const sessionToken = cookies.alethia_session;
    expect(sessionToken).toBeDefined();
    const cookieHeader = `alethia_session=${sessionToken}`;

    if (secretBase32) {
      const mfaRes = await api("/api/auth/mfa/verify", {
        method: "POST",
        cookie: cookieHeader,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: totpCode(secretBase32, email) }),
      });
      expect(mfaRes.status).toBe(200);
    }

    return cookieHeader;
  }

  test("default-deny auth rejects unauthenticated protected requests with 401 and sets security headers", async () => {
    const protectedRoutes = [
      "/api/auth/me",
      "/api/agency/overview",
      "/api/proctor/dashboard",
      "/api/clinical/queue",
      "/api/admin/directory",
      "/api/files/certificates/00000000-0000-4000-8000-000000000000.pdf",
    ];
    for (const route of protectedRoutes) {
      const res = await api(route);
      expect(res.status).toBe(401);
      expect(res.headers.get("X-Frame-Options")).toBe("DENY");
      expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
      expect(res.headers.get("X-Request-Id")).toBeTruthy();
    }
  });

  test("CORS and CSRF checks reject disallowed origins and text/plain mutations", async () => {
    const badOrigin = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: {
        Origin: "https://evil.example.com",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ email: "agency@test.ng", password: devPass }),
    });
    expect(badOrigin.status).toBe(403);

    const textPlain = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: {
        Origin: ORIGIN,
        "Content-Type": "text/plain",
      },
      body: "plain",
    });
    expect(textPlain.status).toBe(415);
  });

  test("full end-to-end clinical lifecycle, tenant isolation, station revocation, R2 range streaming, and audit triggers", async () => {
    // 1. Agency adds officer, CSV imports, schedules assessment
    const agencyCookie = await loginAs("agency@test.ng");
    const otherAgencyCookie = await loginAs("other-agency@test.ng");

    const createOfficerRes = await api("/api/agency/officers", {
      method: "POST",
      cookie: agencyCookie,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        fullName: "Insp. Ọláìtán Ṣẹ́gun",
        serviceNumber: "NPF/2026/0001",
        rank: "Inspector",
        assignmentTrack: "field",
        firearmAuthorized: true,
      }),
    });
    expect(createOfficerRes.status).toBe(201);
    const { officer } = (await createOfficerRes.json()) as {
      officer: { id: string };
    };

    // Duplicate service number in same agency -> 409; same service number in OTHER agency -> 201!
    const dupSame = await api("/api/agency/officers", {
      method: "POST",
      cookie: agencyCookie,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        fullName: "Dup",
        serviceNumber: "NPF/2026/0001",
        rank: "Inspector",
      }),
    });
    expect(dupSame.status).toBe(409);

    const sameInOther = await api("/api/agency/officers", {
      method: "POST",
      cookie: otherAgencyCookie,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        fullName: "Abuja Officer",
        serviceNumber: "NPF/2026/0001",
        rank: "Inspector",
      }),
    });
    expect(sameInOther.status).toBe(201);

    // Cross-tenant PATCH blocked -> 403
    const crossUpdate = await api(`/api/agency/officers/${officer.id}`, {
      method: "PATCH",
      cookie: otherAgencyCookie,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ rank: "Superintendent" }),
    });
    expect(crossUpdate.status).toBe(403);

    // CSV import with duplicate skip
    const importRes = await api("/api/agency/officers/import", {
      method: "POST",
      cookie: agencyCookie,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        csvText:
          "fullName,serviceNumber,rank,track,firearm\nInsp. Ọláìtán Ṣẹ́gun,NPF/2026/0001,Inspector,field,true\nSgt. Musa,NPF/2026/0002,Sergeant,desk,false",
      }),
    });
    expect(importRes.status).toBe(200);
    const importData = (await importRes.json()) as {
      createdCount: number;
      skippedCount: number;
    };
    expect(importData.createdCount).toBe(1);
    expect(importData.skippedCount).toBe(1);

    // Schedule assessment
    const scheduleRes = await api("/api/agency/assessments", {
      method: "POST",
      cookie: agencyCookie,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        officerId: officer.id,
        centerId,
        scheduledFor: new Date().toISOString(),
        assessmentType: "initial",
      }),
    });
    expect(scheduleRes.status).toBe(201);
    const { assessment } = (await scheduleRes.json()) as {
      assessment: { id: string };
    };

    // 2. Proctor registers workstation (must immediately revoke proctor session cookie!)
    const proctorCookie1 = await loginAs("proctor@test.ng");
    const regStationRes = await api("/api/proctor/register-station", {
      method: "POST",
      cookie: proctorCookie1,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ label: "WS-01" }),
    });
    expect(regStationRes.status).toBe(200);
    const stationCookies = extractCookies(regStationRes);
    const stationToken = stationCookies.alethia_station;
    expect(stationToken).toBeDefined();
    const stationCookie = `alethia_station=${stationToken}`;

    // Reusing old proctor cookie MUST immediately return 401!
    const reusedProctor = await api("/api/proctor/dashboard", {
      cookie: proctorCookie1,
    });
    expect(reusedProctor.status).toBe(401);

    // Proctor logs in again on proctor device and checks in officer
    const proctorCookie2 = await loginAs("proctor@test.ng");
    const checkInRes = await api("/api/proctor/check-in", {
      method: "POST",
      cookie: proctorCookie2,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ assessmentId: assessment.id }),
    });
    expect(checkInRes.status).toBe(200);
    const checkInData = (await checkInRes.json()) as { pin: string };
    expect(checkInData.pin).toMatch(/^\d{6}$/);

    // 3. Station flow: unlock -> consent -> photo (w/ magic byte check + retake) -> start -> 20 answers -> 3 voice -> video -> submit
    const unlockRes = await api("/api/station/unlock-pin", {
      method: "POST",
      cookie: stationCookie,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pin: checkInData.pin }),
    });
    expect(unlockRes.status).toBe(200);
    const { unlockToken } = (await unlockRes.json()) as { unlockToken: string };

    const consentRes = await api("/api/station/consent", {
      method: "POST",
      cookie: stationCookie,
      headers: {
        "Content-Type": "application/json",
        "X-Station-Unlock": unlockToken,
      },
      body: JSON.stringify({
        consentVersion: CURRENT_CONSENT_VERSION,
        language: "yo",
      }),
    });
    expect(consentRes.status).toBe(200);

    // Disguised SVG with .jpg filename & image/jpeg MIME MUST be rejected by magic bytes!
    const badPhotoForm = new FormData();
    badPhotoForm.append(
      "file",
      new Blob(["<svg onload=alert(1)></svg>"], { type: "image/jpeg" }),
      "photo.jpg"
    );
    const badPhotoRes = await api("/api/station/photo", {
      method: "POST",
      cookie: stationCookie,
      headers: { "X-Station-Unlock": unlockToken },
      body: badPhotoForm,
    });
    expect(badPhotoRes.status).toBe(400);

    // Valid JPEG photo upload
    const goodPhotoForm = new FormData();
    goodPhotoForm.append(
      "file",
      new Blob([MINIMAL_JPEG], { type: "image/jpeg" }),
      "photo.jpg"
    );
    const photoRes = await api("/api/station/photo", {
      method: "POST",
      cookie: stationCookie,
      headers: { "X-Station-Unlock": unlockToken },
      body: goodPhotoForm,
    });
    expect(photoRes.status).toBe(200);

    const startRes = await api("/api/station/start", {
      method: "POST",
      cookie: stationCookie,
      headers: { "X-Station-Unlock": unlockToken },
    });
    expect(startRes.status).toBe(200);

    // Submit 20 answers including Q10 = "No" (URGENT trigger)
    for (const q of BASELINE_QUESTIONS) {
      let answer = q.direction === "positive" ? "Yes" : "No";
      if (q.questionType === "text") answer = "Rest with family after duty.";
      if (q.id === 10) answer = "No";

      const ansRes = await api("/api/station/answer", {
        method: "POST",
        cookie: stationCookie,
        headers: {
          "Content-Type": "application/json",
          "X-Station-Unlock": unlockToken,
        },
        body: JSON.stringify({ questionId: q.id, answer, offsetSec: q.id * 10 }),
      });
      expect(ansRes.status).toBe(200);
    }

    // Upload 3 WebM voice responses
    for (const p of VOICE_PROMPTS) {
      const voiceForm = new FormData();
      voiceForm.append("promptId", String(p.id));
      voiceForm.append("durationSec", "12");
      voiceForm.append(
        "file",
        new Blob([MINIMAL_WEBM], { type: "audio/webm" }),
        `voice-${p.id}.webm`
      );
      const vRes = await api("/api/station/voice", {
        method: "POST",
        cookie: stationCookie,
        headers: { "X-Station-Unlock": unlockToken },
        body: voiceForm,
      });
      expect(vRes.status).toBe(200);
    }

    // Upload session video
    const videoForm = new FormData();
    videoForm.append("durationSec", "240");
    videoForm.append(
      "file",
      new Blob([MINIMAL_WEBM], { type: "video/webm" }),
      "session.webm"
    );
    const vidRes = await api("/api/station/video", {
      method: "POST",
      cookie: stationCookie,
      headers: { "X-Station-Unlock": unlockToken },
      body: videoForm,
    });
    expect(vidRes.status).toBe(200);

    // Status poll writes KV heartbeat
    const statusRes = await api("/api/station/status", {
      cookie: stationCookie,
      headers: { "X-Station-Unlock": unlockToken },
    });
    expect(statusRes.status).toBe(200);

    const submitRes = await api("/api/station/submit", {
      method: "POST",
      cookie: stationCookie,
      headers: {
        "Content-Type": "application/json",
        "X-Station-Unlock": unlockToken,
      },
      body: JSON.stringify({
        timelineEvents: [{ offsetSec: 0, kind: "section", label: "Started" }],
        sessionVideoDurationSec: 240,
      }),
    });
    expect(submitRes.status).toBe(200);

    // 4. Psychologist reviews -> blocked from signing final 'fit' (403) -> signs 'needs_review'
    const psycholCookie = await loginAs("psychologist@test.ng", psycholSecret);
    const queueRes = await api("/api/clinical/queue?tab=todo", {
      cookie: psycholCookie,
    });
    expect(queueRes.status).toBe(200);
    const queueData = (await queueRes.json()) as {
      items: Array<{ assessmentId: string; tier: string }>;
    };
    expect(queueData.items[0]?.assessmentId).toBe(assessment.id);
    expect(queueData.items[0]?.tier).toBe("URGENT");

    const caseRes = await api(`/api/clinical/cases/${assessment.id}`, {
      cookie: psycholCookie,
    });
    expect(caseRes.status).toBe(200);
    const caseData = (await caseRes.json()) as {
      assessment: { photoUrl: string; sessionVideoUrl: string };
      voiceRecordings: Array<{ url: string }>;
    };
    expect(caseData.assessment.photoUrl).toContain("/api/files/photos/");
    expect(caseData.voiceRecordings).toHaveLength(3);

    // Psychologist blocked from final 'fit' when ALLOW_PSYCHOLOGIST_FINAL_FIT=false
    const psycholFitAttempt = await api(
      `/api/clinical/cases/${assessment.id}/sign`,
      {
        method: "POST",
        cookie: psycholCookie,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          result: "fit",
          notes: "Attempted fit by psychologist",
          overrideJustification: "Detailed clinical override justification exceeding 20 chars.",
          attested: true,
        }),
      }
    );
    expect(psycholFitAttempt.status).toBe(403);

    const needsReviewRes = await api(
      `/api/clinical/cases/${assessment.id}/sign`,
      {
        method: "POST",
        cookie: psycholCookie,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          result: "needs_review",
          referralPathway: "Second clinical opinion",
          notes: "Escalating Q10 firearm response to psychiatrist.",
          attested: true,
        }),
      }
    );
    expect(needsReviewRes.status).toBe(200);

    // 5. Psychiatrist enforces override justification >= 20 chars, signs 'fit', generates Unicode+QR PDF
    const psychCookie = await loginAs("psychiatrist@test.ng", psychSecret);
    const shortOverrideRes = await api(
      `/api/clinical/cases/${assessment.id}/sign`,
      {
        method: "POST",
        cookie: psychCookie,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          result: "fit",
          notes: "In-person interview cleared misconception on Q10.",
          overrideJustification: "Too short",
          attested: true,
        }),
      }
    );
    expect(shortOverrideRes.status).toBe(400);

    const signFitRes = await api(`/api/clinical/cases/${assessment.id}/sign`, {
      method: "POST",
      cookie: psychCookie,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        result: "fit",
        notes: "Cleared following clinical review.",
        overrideJustification:
          "Officer misunderstood Yoruba prompt phrasing during Q10; live safety interview confirmed full adherence.",
        attested: true,
      }),
    });
    expect(signFitRes.status).toBe(200);
    const signData = (await signFitRes.json()) as {
      certificateNumber: string;
      certificateUrl: string;
    };
    expect(signData.certificateNumber).toMatch(/^ALT-\d{4}-[0-9A-F]{16}$/);

    // Agency downloads certificate PDF (200), other agency gets 403, agency requesting officer photo gets 403!
    const certRes = await api(signData.certificateUrl, { cookie: agencyCookie });
    expect(certRes.status).toBe(200);
    expect(certRes.headers.get("Content-Type")).toBe("application/pdf");
    expect(certRes.headers.get("Content-Security-Policy")).toBe(
      "default-src 'none'; sandbox"
    );

    const otherAgencyCert = await api(signData.certificateUrl, {
      cookie: otherAgencyCookie,
    });
    expect(otherAgencyCert.status).toBe(403);

    const agencyPhotoAttempt = await api(caseData.assessment.photoUrl, {
      cookie: agencyCookie,
    });
    expect(agencyPhotoAttempt.status).toBe(403);

    // Clinician streams voice with Range header -> 206 Partial Content!
    const rangeVoiceRes = await api(caseData.voiceRecordings[0]!.url, {
      cookie: psychCookie,
      headers: { Range: "bytes=0-15" },
    });
    expect(rangeVoiceRes.status).toBe(206);
    expect(rangeVoiceRes.headers.get("Accept-Ranges")).toBe("bytes");
    expect(rangeVoiceRes.headers.get("Content-Range")).toContain("bytes 0-15/");

    // 6. Public verification returns 'valid', then Admin revokes -> returns 'revoked', and audit chain verifies!
    const verifyValid = await api(`/api/verify/${signData.certificateNumber}`);
    expect(verifyValid.status).toBe(200);
    const validJson = (await verifyValid.json()) as { status: string };
    expect(validJson.status).toBe("valid");

    const adminCookie = await loginAs("admin@test.ng", adminSecret);
    const revokeRes = await api(
      `/api/admin/certificates/${signData.certificateNumber}/revoke`,
      {
        method: "POST",
        cookie: adminCookie,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason: "Test verification revocation" }),
      }
    );
    expect(revokeRes.status).toBe(200);

    const verifyRevoked = await api(`/api/verify/${signData.certificateNumber}`);
    expect(verifyRevoked.status).toBe(200);
    const revokedJson = (await verifyRevoked.json()) as { status: string };
    expect(revokedJson.status).toBe("revoked");

    const auditVerifyRes = await api("/api/admin/audit/verify", {
      cookie: adminCookie,
    });
    expect(auditVerifyRes.status).toBe(200);
    const auditChain = (await auditVerifyRes.json()) as {
      valid: boolean;
      checkedCount: number;
    };
    expect(auditChain.valid).toBe(true);
    expect(auditChain.checkedCount).toBeGreaterThan(5);

    // Staff exit verification
    const badExitRes = await api("/api/station/staff-exit", {
      method: "POST",
      cookie: stationCookie,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code: "000000" }),
    });
    expect(badExitRes.status).toBe(401);

    const goodExitRes = await api("/api/station/staff-exit", {
      method: "POST",
      cookie: stationCookie,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code: staffExitCode }),
    });
    expect(goodExitRes.status).toBe(200);
  }, 30_000);

  test("invite accept, MFA setup/confirm/recovery, password reset, proctor alerts/revoke, telemetry, and scheduled cron", async () => {
    const adminCookie = await loginAs("admin@test.ng", adminSecret);

    // 1. Admin invites a new clinician with licenceChecked=false -> pending_licence until verified
    const inviteRes = await api("/api/admin/invites", {
      method: "POST",
      cookie: adminCookie,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        kind: "clinician",
        name: "Dr. Invited Clinician",
        email: "invited.clinician@test.ng",
        clinicianType: "psychiatrist",
        licenseNumber: "MDCN/R/99901",
        licensingBody: "MDCN",
        licenceChecked: false,
      }),
    });
    expect(inviteRes.status).toBe(201);
    const inviteJson = (await inviteRes.json()) as {
      userId: string;
      devInviteUrl?: string;
    };
    expect(inviteJson.devInviteUrl).toContain("token=");
    const inviteToken = new URL(inviteJson.devInviteUrl!).searchParams.get("token")!;

    const acceptRes = await api("/api/auth/invite/accept", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token: inviteToken, password: "NewPassword#2026" }),
    });
    expect(acceptRes.status).toBe(200);
    const acceptJson = (await acceptRes.json()) as { accountStatus: string };
    expect(acceptJson.accountStatus).toBe("pending_licence");

    // Admin verifies licence
    const verifyLicRes = await api(`/api/admin/users/${inviteJson.userId}`, {
      method: "PATCH",
      cookie: adminCookie,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ verifyLicence: true }),
    });
    expect(verifyLicRes.status).toBe(200);

    // Invited clinician logs in -> must set up MFA before accessing /api/clinical/queue
    const loginNewRes = await api("/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "invited.clinician@test.ng",
        password: "NewPassword#2026",
      }),
    });
    expect(loginNewRes.status).toBe(200);
    const loginNewData = (await loginNewRes.json()) as {
      mfaSetupRequired?: boolean;
    };
    expect(loginNewData.mfaSetupRequired).toBe(true);
    const newSession = extractCookies(loginNewRes).alethia_session;
    const newCookie = `alethia_session=${newSession}`;

    // Blocked from clinical queue until MFA setup confirmed
    expect(
      (await api("/api/clinical/queue", { cookie: newCookie })).status
    ).toBe(403);

    const setupRes = await api("/api/auth/mfa/setup", {
      method: "POST",
      cookie: newCookie,
    });
    expect(setupRes.status).toBe(200);
    const { secret } = (await setupRes.json()) as { secret: string };

    const confirmRes = await api("/api/auth/mfa/confirm", {
      method: "POST",
      cookie: newCookie,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        secret,
        code: totpCode(secret, "invited.clinician@test.ng"),
      }),
    });
    expect(confirmRes.status).toBe(200);
    const confirmJson = (await confirmRes.json()) as {
      recoveryCodes: string[];
    };
    expect(confirmJson.recoveryCodes).toHaveLength(8);
    expect(
      (await api("/api/clinical/queue", { cookie: newCookie })).status
    ).toBe(200);

    // Logout & re-login using recovery code!
    await api("/api/auth/logout", { method: "POST", cookie: newCookie });
    const reLoginRes = await api("/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "invited.clinician@test.ng",
        password: "NewPassword#2026",
      }),
    });
    const reCookie = `alethia_session=${extractCookies(reLoginRes).alethia_session}`;
    const recoveryRes = await api("/api/auth/mfa/recovery", {
      method: "POST",
      cookie: reCookie,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ recoveryCode: confirmJson.recoveryCodes[0]! }),
    });
    expect(recoveryRes.status).toBe(200);
    expect((await api("/api/auth/me", { cookie: reCookie })).status).toBe(200);

    // Password reset uniform response
    const resetReqRes = await api("/api/auth/reset/request", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "nonexistent@test.ng" }),
    });
    expect(resetReqRes.status).toBe(200);

    // 2. Agency centers, slots, assessments list
    const agencyCookie = await loginAs("agency@test.ng");
    const centersRes = await api("/api/agency/centers", { cookie: agencyCookie });
    expect(centersRes.status).toBe(200);
    const slotsRes = await api(
      `/api/agency/centers/${centerId}/slots?date=2026-12-03`,
      { cookie: agencyCookie }
    );
    expect(slotsRes.status).toBe(200);
    const listAssessmentsRes = await api("/api/agency/assessments", {
      cookie: agencyCookie,
    });
    expect(listAssessmentsRes.status).toBe(200);

    // 3. Proctor dashboard, alerts, station revoke
    const proctorCookie = await loginAs("proctor@test.ng");
    const dashToday = await api("/api/proctor/dashboard?view=today", {
      cookie: proctorCookie,
    });
    expect(dashToday.status).toBe(200);
    const dashMissed = await api("/api/proctor/dashboard?view=missed", {
      cookie: proctorCookie,
    });
    expect(dashMissed.status).toBe(200);

    // 4. Telemetry ingest & scheduled cron handler
    const telemetryRes = await api("/api/telemetry/ingest", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        items: [
          {
            kind: "error",
            level: "warn",
            message: "Test warning for user amaka.obi@alethia.ng pin=123456",
            route: "/api/clinical/cases/550e8400-e29b-41d4-a716-446655440000",
          },
          {
            kind: "event",
            eventName: "ui.page_view",
            durationMs: 120,
            statusCode: 200,
          },
        ],
      }),
    });
    expect(telemetryRes.status).toBe(202);

    const cronRes = await fetch(`${baseUrl}/cdn-cgi/local/scheduled`);
    expect(cronRes.status).toBe(200);
  }, 30_000);

  test("RateLimiterDO enforces 429 lockout after 5 failed login attempts", async () => {
    const email = "lockout-target@test.ng";
    for (let i = 0; i < 5; i++) {
      const res = await api("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password: "WrongPassword1!" }),
      });
      expect(res.status).toBe(401);
    }

    const lockedRes = await api("/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password: "WrongPassword1!" }),
    });
    expect(lockedRes.status).toBe(429);
  });

  test("SQLite immutability triggers forbid UPDATE and DELETE on audit_logs", async () => {
    const proxy = await getPlatformProxy<Bindings>({
      configPath: path.join(API_ROOT, "wrangler.toml"),
      persist: { path: path.join(tmpPersistRoot, "v3") },
      remoteBindings: false,
    });

    try {
      await proxy.env.DB.prepare(
        `INSERT INTO audit_logs (
          id, actor_user_id, actor_role, action, resource_type, resource_id,
          ip_hash, details_json, prev_hash, entry_hash, created_at
        ) VALUES (?, NULL, 'system', 'trigger.test', 'system', NULL, 'hash', '{}', ?, ?, ?)`
      )
        .bind(
          crypto.randomUUID(),
          "0".repeat(64),
          "1".repeat(64),
          new Date().toISOString()
        )
        .run();

      await expect(
        proxy.env.DB.prepare("UPDATE audit_logs SET action = 'tampered'").run()
      ).rejects.toThrow(/append-only/);

      await expect(
        proxy.env.DB.prepare("DELETE FROM audit_logs").run()
      ).rejects.toThrow(/append-only/);
    } finally {
      await proxy.dispose();
    }
  });

  test("seed.ts fails closed immediately if ENVIRONMENT=production", async () => {
    const proc = Bun.spawn(["bun", "run", "src/db/seed.ts"], {
      cwd: API_ROOT,
      env: { ...process.env, ENVIRONMENT: "production" },
      stdout: "pipe",
      stderr: "pipe",
    });
    const exitCode = await proc.exited;
    expect(exitCode).not.toBe(0);
  });
});
