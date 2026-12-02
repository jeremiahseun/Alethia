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
  addDays,
  watDateKey,
} from "@alethia/shared";
import * as OTPAuth from "otpauth";
import { getPlatformProxy } from "wrangler";
import type { Bindings } from "../../src/env";
import { encryptMfaSecret, scryptHash } from "../../src/services/crypto";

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

const MINIMAL_MP4 = new Uint8Array([
  0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x4d, 0x34, 0x41, 0x20,
  0x00, 0x00, 0x00, 0x00, 0x4d, 0x34, 0x41, 0x20, 0x69, 0x73, 0x6f, 0x6d,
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

function extractCookies(res: Response): Record<string, string> {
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

describe("Wave 1 Full End-to-End Lifecycle & Redesign Contract Suite", () => {
  let tmpPersistRoot = "";
  let baseUrl = "";
  let wranglerProc: ReturnType<typeof Bun.spawn> | null = null;

  const adminId = "70000000-0000-4000-8000-000000000001";
  const adminSecret = "NB2W45DFOIZA45DFNB2W45DFOIZA45DF";
  const adminPass = "AdminBootstrap#2026!";
  const staffPass = "OnboardedPass#2026!";

  beforeAll(async () => {
    tmpPersistRoot = fs.mkdtempSync(path.join(os.tmpdir(), "alethia-e2e-int-"));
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

      const nowIso = new Date().toISOString();
      const adminPassHash = await scryptHash(adminPass);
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
            `INSERT INTO users (
              id, email, password_hash, role, clinician_type, name, agency_id, center_id,
              account_status, mfa_secret_enc, mfa_enabled, is_active, created_at, updated_at
            ) VALUES (?, 'admin@alethia-int.ng', ?, 'admin', NULL, 'Root System Admin', NULL, NULL, 'active', ?, 1, 1, ?, ?)`
          )
          .bind(
            adminId,
            adminPassHash,
            encryptMfaSecret(adminSecret, mfaKey),
            nowIso,
            nowIso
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

  async function loginStaff(
    email: string,
    password: string,
    secretBase32?: string,
    ip = "203.0.113.1"
  ): Promise<string> {
    const res = await api("/api/auth/login", {
      method: "POST",
      ip,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password }),
    });
    expect(res.status).toBe(200);
    const token = extractCookies(res).alethia_session;
    expect(token).toBeDefined();
    const cookie = `alethia_session=${token}`;

    if (secretBase32) {
      const mfaRes = await api("/api/auth/mfa/verify", {
        method: "POST",
        ip,
        cookie,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: totpCode(secretBase32, email) }),
      });
      expect(mfaRes.status).toBe(200);
    }

    return cookie;
  }

  test("complete Wave 1 & Redesign lifecycle from Admin invite to Cert Revocation", async () => {
    // 1. Admin logs in & invites Agency Admin, Proctor (with new CBT centre), Psychologist, Psychiatrist
    const adminCookie = await loginStaff(
      "admin@alethia-int.ng",
      adminPass,
      adminSecret,
      "203.0.113.10"
    );

    const inviteAgencyRes = await api("/api/admin/invites", {
      method: "POST",
      cookie: adminCookie,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        kind: "agency",
        agencyName: "Lagos Police Command",
        serviceType: "Law Enforcement",
        state: "Lagos",
        adminName: "DCP Folake Adeyemi",
        email: "agency.cmd@alethia-int.ng",
      }),
    });
    expect(inviteAgencyRes.status).toBe(201);
    const agencyInvite = (await inviteAgencyRes.json()) as {
      devInviteUrl: string;
    };

    const inviteProctorRes = await api("/api/admin/invites", {
      method: "POST",
      cookie: adminCookie,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        kind: "proctor",
        name: "Kemi Olatunji",
        email: "proctor.ikeja@alethia-int.ng",
        newCenter: {
          name: "Ikeja CBT Hub",
          address: "14 Oba Akran Avenue, Ikeja",
          state: "Lagos",
          staffExitCode: "842910",
        },
      }),
    });
    expect(inviteProctorRes.status).toBe(201);
    const proctorInvite = (await inviteProctorRes.json()) as {
      devInviteUrl: string;
    };

    const invitePsycholRes = await api("/api/admin/invites", {
      method: "POST",
      cookie: adminCookie,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        kind: "clinician",
        name: "Dr. Tolu Bankole",
        email: "psychologist@alethia-int.ng",
        clinicianType: "psychologist",
        licenseNumber: "NACCP/2021/0881",
        licensingBody: "NACCP",
        licenceChecked: true,
      }),
    });
    expect(invitePsycholRes.status).toBe(201);
    const psycholInvite = (await invitePsycholRes.json()) as {
      devInviteUrl: string;
    };

    const invitePsychRes = await api("/api/admin/invites", {
      method: "POST",
      cookie: adminCookie,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        kind: "clinician",
        name: "Dr. Ọláìtán Àjàyí",
        email: "psychiatrist@alethia-int.ng",
        clinicianType: "psychiatrist",
        licenseNumber: "MDCN/R/45120",
        licensingBody: "MDCN",
        licenceChecked: false,
      }),
    });
    expect(invitePsychRes.status).toBe(201);
    const psychInvite = (await invitePsychRes.json()) as {
      userId: string;
      devInviteUrl: string;
    };

    // Accept all invites
    for (const [url, expectedStatus] of [
      [agencyInvite.devInviteUrl, "active"],
      [proctorInvite.devInviteUrl, "active"],
      [psycholInvite.devInviteUrl, "active"],
      [psychInvite.devInviteUrl, "pending_licence"],
    ] as const) {
      const token = new URL(url).searchParams.get("token")!;
      const acc = await api("/api/auth/invite/accept", {
        method: "POST",
        ip: "203.0.113.11",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, password: staffPass }),
      });
      expect(acc.status).toBe(200);
      expect(((await acc.json()) as { accountStatus: string }).accountStatus).toBe(
        expectedStatus
      );
    }

    // Verify Psychiatrist licence
    const verifyLic = await api(`/api/admin/users/${psychInvite.userId}`, {
      method: "PATCH",
      cookie: adminCookie,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ verifyLicence: true }),
    });
    expect(verifyLic.status).toBe(200);

    // Enroll MFA for Psychologist & Psychiatrist + test single-use recovery code!
    const enrollMfa = async (email: string) => {
      const loginRes = await api("/api/auth/login", {
        method: "POST",
        ip: "203.0.113.12",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password: staffPass }),
      });
      expect(loginRes.status).toBe(200);
      const cookie = `alethia_session=${extractCookies(loginRes).alethia_session}`;
      const setupRes = await api("/api/auth/mfa/setup", {
        method: "POST",
        cookie,
      });
      expect(setupRes.status).toBe(200);
      const { secret } = (await setupRes.json()) as { secret: string };
      const confirmRes = await api("/api/auth/mfa/confirm", {
        method: "POST",
        cookie,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ secret, code: totpCode(secret, email) }),
      });
      expect(confirmRes.status).toBe(200);
      const { recoveryCodes } = (await confirmRes.json()) as {
        recoveryCodes: string[];
      };
      return { cookie, secret, recoveryCodes };
    };

    const psycholMfa = await enrollMfa("psychologist@alethia-int.ng");
    const psychMfa = await enrollMfa("psychiatrist@alethia-int.ng");

    // Verify recovery code login works once and rejects reuse
    await api("/api/auth/logout", { method: "POST", cookie: psychMfa.cookie });
    const preRecLogin = await api("/api/auth/login", {
      method: "POST",
      ip: "203.0.113.13",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "psychiatrist@alethia-int.ng",
        password: staffPass,
      }),
    });
    const recCookie = `alethia_session=${extractCookies(preRecLogin).alethia_session}`;
    const recOk = await api("/api/auth/mfa/recovery", {
      method: "POST",
      ip: "203.0.113.13",
      cookie: recCookie,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ recoveryCode: psychMfa.recoveryCodes[0]! }),
    });
    expect(recOk.status).toBe(200);

    // Reusing same recovery code MUST fail with 401
    const preRecLogin2 = await api("/api/auth/login", {
      method: "POST",
      ip: "203.0.113.13",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "psychiatrist@alethia-int.ng",
        password: staffPass,
      }),
    });
    const recCookie2 = `alethia_session=${extractCookies(preRecLogin2).alethia_session}`;
    const recReplay = await api("/api/auth/mfa/recovery", {
      method: "POST",
      ip: "203.0.113.13",
      cookie: recCookie2,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ recoveryCode: psychMfa.recoveryCodes[0]! }),
    });
    expect(recReplay.status).toBe(401);

    // 2. Agency CSV imports 3 officers, checks centre slots, books urgent, routine, and missed assessments
    const agencyCookie = await loginStaff(
      "agency.cmd@alethia-int.ng",
      staffPass,
      undefined,
      "203.0.113.14"
    );

    const importRes = await api("/api/agency/officers/import", {
      method: "POST",
      cookie: agencyCookie,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        csvText: [
          "fullName,serviceNumber,rank,track,firearm",
          "Insp. Ọláìtán Ṣẹ́gun,NPF/2026/1001,Inspector,field,true",
          "Sgt. Musa Ibrahim,NPF/2026/1002,Sergeant,field,true",
          "Cpl. Amina Bello,NPF/2026/1003,Corporal,desk,false",
        ].join("\n"),
      }),
    });
    expect(importRes.status).toBe(200);
    expect(((await importRes.json()) as { createdCount: number }).createdCount).toBe(
      3
    );

    const rosterRes = await api("/api/agency/officers", {
      cookie: agencyCookie,
    });
    expect(rosterRes.status).toBe(200);
    const rosterData = (await rosterRes.json()) as {
      items: Array<{ id: string; serviceNumber: string }>;
    };
    const urgentOfficer = rosterData.items.find(
      (o) => o.serviceNumber === "NPF/2026/1001"
    )!;
    const routineOfficer = rosterData.items.find(
      (o) => o.serviceNumber === "NPF/2026/1002"
    )!;
    const missedOfficer = rosterData.items.find(
      (o) => o.serviceNumber === "NPF/2026/1003"
    )!;

    const centersRes = await api("/api/agency/centers", {
      cookie: agencyCookie,
    });
    expect(centersRes.status).toBe(200);
    const centersJson = (await centersRes.json()) as {
      items: Array<{ id: string; name: string }>;
    };
    const centerId = centersJson.items[0]!.id;

    const todayKey = watDateKey(new Date());
    const slotsRes = await api(
      `/api/agency/centers/${centerId}/slots?date=${todayKey}`,
      { cookie: agencyCookie }
    );
    expect(slotsRes.status).toBe(200);
    const slotsJson = (await slotsRes.json()) as {
      slots: Array<{ timeWAT: string; scheduledForUtc: string; available: boolean }>;
    };
    expect(slotsJson.slots).toHaveLength(5);
    expect(slotsJson.slots[0]?.available).toBe(true);

    // Book Urgent officer + Routine officer for today, and Missed officer 10h ago (past WAT day if early, or backdated via D1? Wait: if today is >10:00 WAT, 10h ago might still be today; let's book routine & urgent now, and verify missed view on yesterday's date if applicable or check today/search!)
    const book = async (officerId: string, scheduledFor: string) => {
      const res = await api("/api/agency/assessments", {
        method: "POST",
        cookie: agencyCookie,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          officerId,
          centerId,
          scheduledFor,
          assessmentType: "initial",
        }),
      });
      expect(res.status).toBe(201);
      return ((await res.json()) as { assessment: { id: string } }).assessment.id;
    };

    const routineAssessmentId = await book(
      routineOfficer.id,
      new Date().toISOString()
    );
    const urgentAssessmentId = await book(
      urgentOfficer.id,
      new Date().toISOString()
    );
    const missedAssessmentId = await book(
      missedOfficer.id,
      addDays(new Date(), -0.45).toISOString()
    );

    // Ensure missedOfficer's scheduled_for is strictly before today's WAT midnight for missed-view verification
    const proxy = await getPlatformProxy<Bindings>({
      configPath: path.join(API_ROOT, "wrangler.toml"),
      persist: { path: path.join(tmpPersistRoot, "v3") },
      remoteBindings: false,
    });
    try {
      await proxy.env.DB.prepare(
        `UPDATE assessments SET scheduled_for = ? WHERE id = ?`
      )
        .bind(addDays(new Date(), -2).toISOString(), missedAssessmentId)
        .run();
    } finally {
      await proxy.dispose();
    }

    // 3. Proctor registers workstation, verifies today + missed + search views, checks in Routine & Urgent
    const proctorCookie1 = await loginStaff(
      "proctor.ikeja@alethia-int.ng",
      staffPass,
      undefined,
      "203.0.113.15"
    );
    const regStationRes = await api("/api/proctor/register-station", {
      method: "POST",
      cookie: proctorCookie1,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ label: "WS-01" }),
    });
    expect(regStationRes.status).toBe(200);
    const stationCookie = `alethia_station=${extractCookies(regStationRes).alethia_station}`;
    expect(
      (await api("/api/proctor/dashboard", { cookie: proctorCookie1 })).status
    ).toBe(401);

    const proctorCookie = await loginStaff(
      "proctor.ikeja@alethia-int.ng",
      staffPass,
      undefined,
      "203.0.113.15"
    );

    const missedDash = await api(
      "/api/proctor/dashboard?view=missed&search=Amina",
      { cookie: proctorCookie }
    );
    expect(missedDash.status).toBe(200);
    const missedData = (await missedDash.json()) as {
      view: string;
      queue: Array<{ assessmentId: string; serviceNumber: string }>;
    };
    expect(missedData.view).toBe("missed");
    expect(missedData.queue).toHaveLength(1);
    expect(missedData.queue[0]?.assessmentId).toBe(missedAssessmentId);

    const todayDash = await api(
      "/api/proctor/dashboard?view=today&search=1001",
      { cookie: proctorCookie }
    );
    expect(todayDash.status).toBe(200);
    const todayData = (await todayDash.json()) as {
      queue: Array<{ assessmentId: string }>;
    };
    expect(todayData.queue).toHaveLength(1);
    expect(todayData.queue[0]?.assessmentId).toBe(urgentAssessmentId);

    const checkInAndGetPin = async (assessmentId: string): Promise<string> => {
      const res = await api("/api/proctor/check-in", {
        method: "POST",
        cookie: proctorCookie,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ assessmentId }),
      });
      expect(res.status).toBe(200);
      return ((await res.json()) as { pin: string }).pin;
    };

    const routinePin = await checkInAndGetPin(routineAssessmentId);
    const initialUrgentPin = await checkInAndGetPin(urgentAssessmentId);

    // Proctor regenerates PIN -> old PIN stops working, new PIN works
    const regenRes = await api("/api/proctor/regenerate-pin", {
      method: "POST",
      cookie: proctorCookie,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ assessmentId: urgentAssessmentId }),
    });
    expect(regenRes.status).toBe(200);
    const urgentPin = ((await regenRes.json()) as { pin: string }).pin;
    if (urgentPin !== initialUrgentPin) {
      expect(
        (
          await api("/api/station/unlock-pin", {
            method: "POST",
            cookie: stationCookie,
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ pin: initialUrgentPin }),
          })
        ).status
      ).toBe(401);
    }

    // Helper to complete a full station assessment
    const completeOnStation = async (params: {
      pin: string;
      urgentTriggers: boolean;
      useMp4Voice: boolean;
    }) => {
      const unlockRes = await api("/api/station/unlock-pin", {
        method: "POST",
        cookie: stationCookie,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pin: params.pin }),
      });
      expect(unlockRes.status).toBe(200);
      const { unlockToken } = (await unlockRes.json()) as {
        unlockToken: string;
      };

      expect(
        (
          await api("/api/station/language", {
            method: "POST",
            cookie: stationCookie,
            headers: {
              "Content-Type": "application/json",
              "X-Station-Unlock": unlockToken,
            },
            body: JSON.stringify({ language: "pcm" }),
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

      // Hardware alert during session -> surfaces on proctor dashboard -> proctor resolves
      if (params.urgentTriggers) {
        expect(
          (
            await api("/api/station/hardware-alert", {
              method: "POST",
              cookie: stationCookie,
              headers: {
                "Content-Type": "application/json",
                "X-Station-Unlock": unlockToken,
              },
              body: JSON.stringify({
                code: "CAM-02",
                message: "Webcam signal momentarily dropped during preview",
              }),
            })
          ).status
        ).toBe(200);

        const alertDash = await api("/api/proctor/dashboard?view=today", {
          cookie: proctorCookie,
        });
        const alertJson = (await alertDash.json()) as {
          alerts: Array<{ assessmentId: string; alertCode: string }>;
        };
        expect(
          alertJson.alerts.some(
            (a) =>
              a.assessmentId === urgentAssessmentId && a.alertCode === "CAM-02"
          )
        ).toBe(true);

        expect(
          (
            await api("/api/proctor/resolve-alert", {
              method: "POST",
              cookie: proctorCookie,
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                assessmentId: urgentAssessmentId,
                notes: "Reconnected USB webcam cable and verified feed",
              }),
            })
          ).status
        ).toBe(200);
      }

      // Photo capture + retake allowed prior to start
      for (const name of ["photo1.jpg", "photo2.jpg"]) {
        const pf = new FormData();
        pf.append("file", new Blob([MINIMAL_JPEG], { type: "image/jpeg" }), name);
        expect(
          (
            await api("/api/station/photo", {
              method: "POST",
              cookie: stationCookie,
              headers: { "X-Station-Unlock": unlockToken },
              body: pf,
            })
          ).status
        ).toBe(200);
      }

      expect(
        (
          await api("/api/station/start", {
            method: "POST",
            cookie: stationCookie,
            headers: { "X-Station-Unlock": unlockToken },
          })
        ).status
      ).toBe(200);

      // 19 choice + 1 typed answer (Q18)
      for (const q of BASELINE_QUESTIONS) {
        let answer: string = q.direction === "positive" ? "Yes" : "No";
        if (q.questionType === "text") {
          answer =
            "I spend evenings reading, resting with family, and praying before sleep.";
        } else if (params.urgentTriggers && (q.id === 9 || q.id === 10)) {
          // Q9=Yes (contradicts Q3=Yes) and Q10=No (critical trigger)
          answer = q.id === 9 ? "Yes" : "No";
        }
        const ansRes = await api("/api/station/answer", {
          method: "POST",
          cookie: stationCookie,
          headers: {
            "Content-Type": "application/json",
            "X-Station-Unlock": unlockToken,
          },
          body: JSON.stringify({
            questionId: q.id,
            answer,
            offsetSec: q.id * 12,
          }),
        });
        expect(ansRes.status).toBe(200);
      }

      // 3 voice recordings (WebM or Safari MP4/M4A ftyp)
      for (const vp of VOICE_PROMPTS) {
        const vf = new FormData();
        vf.append("promptId", String(vp.id));
        vf.append("durationSec", "15");
        vf.append("offsetSec", String(260 + vp.id * 20));
        vf.append(
          "file",
          new Blob([params.useMp4Voice ? MINIMAL_MP4 : MINIMAL_WEBM], {
            type: params.useMp4Voice ? "audio/mp4" : "audio/webm",
          }),
          `prompt-${vp.id}.${params.useMp4Voice ? "m4a" : "webm"}`
        );
        expect(
          (
            await api("/api/station/voice", {
              method: "POST",
              cookie: stationCookie,
              headers: { "X-Station-Unlock": unlockToken },
              body: vf,
            })
          ).status
        ).toBe(200);
      }

      // Session video upload
      const vidForm = new FormData();
      vidForm.append("durationSec", "360");
      vidForm.append(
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
            body: vidForm,
          })
        ).status
      ).toBe(200);

      // Submit with session_timeline_json chapters
      const submitRes = await api("/api/station/submit", {
        method: "POST",
        cookie: stationCookie,
        headers: {
          "Content-Type": "application/json",
          "X-Station-Unlock": unlockToken,
        },
        body: JSON.stringify({
          timelineEvents: [
            { offsetSec: 0, kind: "section", label: "Assessment started" },
            {
              offsetSec: 120,
              kind: "flagged",
              label: "Q10 firearms safety flag",
              questionId: 10,
            },
            { offsetSec: 280, kind: "section", label: "Voice prompts started" },
          ],
          sessionVideoDurationSec: 360,
        }),
      });
      expect(submitRes.status).toBe(200);
    };

    // Submit Routine FIRST (earlier submitted_at), Urgent SECOND (later submitted_at)
    // to prove URGENT sorts ahead of ROUTINE in queue!
    await completeOnStation({
      pin: routinePin,
      urgentTriggers: false,
      useMp4Voice: false,
    });
    await completeOnStation({
      pin: urgentPin,
      urgentTriggers: true,
      useMp4Voice: true,
    });

    // 4. Clinician Queue: URGENT must appear first!
    const psycholCookie = psycholMfa.cookie;
    const queueRes = await api("/api/clinical/queue?tab=todo", {
      cookie: psycholCookie,
    });
    expect(queueRes.status).toBe(200);
    const queueData = (await queueRes.json()) as {
      items: Array<{ assessmentId: string; tier: string }>;
    };
    expect(queueData.items).toHaveLength(2);
    expect(queueData.items[0]?.assessmentId).toBe(urgentAssessmentId);
    expect(queueData.items[0]?.tier).toBe("URGENT");
    expect(queueData.items[1]?.assessmentId).toBe(routineAssessmentId);
    expect(queueData.items[1]?.tier).toBe("ROUTINE");

    // Read dossier (checks Q18, timelineEvents, contradictoryPairs, criticalTriggers, video/voice URLs)
    const dossierRes = await api(`/api/clinical/cases/${urgentAssessmentId}`, {
      cookie: psycholCookie,
    });
    expect(dossierRes.status).toBe(200);
    const dossier = (await dossierRes.json()) as {
      assessment: {
        photoUrl: string;
        sessionVideoUrl: string;
        timelineEvents: Array<{ kind: string; label: string }>;
      };
      evaluation: {
        tier: string;
        criticalTriggers: number[];
        contradictoryPairs: Array<{ pairGroup: string }>;
        scoredAnswers: Array<{ questionId: number; questionType: string; answer: string }>;
      };
      voiceRecordings: Array<{ url: string; mimeType: string }>;
    };
    expect(dossier.evaluation.tier).toBe("URGENT");
    expect(dossier.evaluation.criticalTriggers).toContain(10);
    expect(dossier.evaluation.contradictoryPairs.length).toBeGreaterThanOrEqual(1);
    expect(dossier.assessment.timelineEvents).toHaveLength(3);
    expect(dossier.assessment.sessionVideoUrl).toContain("/api/files/videos/");
    const q18 = dossier.evaluation.scoredAnswers.find((a) => a.questionId === 18);
    expect(q18?.questionType).toBe("text");
    expect(q18?.answer).toContain("resting with family");
    expect(dossier.voiceRecordings).toHaveLength(3);
    expect(dossier.voiceRecordings[0]?.mimeType).toBe("audio/mp4");

    // Stream video with HTTP Range 206 + verify CSP sandbox + CORS + X-Request-Id!
    const videoRangeRes = await api(dossier.assessment.sessionVideoUrl, {
      cookie: psycholCookie,
      headers: {
        Origin: ORIGIN,
        Range: "bytes=0-15",
      },
    });
    expect(videoRangeRes.status).toBe(206);
    expect(videoRangeRes.headers.get("Accept-Ranges")).toBe("bytes");
    expect(videoRangeRes.headers.get("Content-Range")).toContain("bytes 0-15/");
    expect(videoRangeRes.headers.get("Content-Security-Policy")).toBe(
      "default-src 'none'; sandbox"
    );
    expect(videoRangeRes.headers.get("Cache-Control")).toBe("private, no-store");
    expect(videoRangeRes.headers.get("Access-Control-Allow-Origin")).toBe(ORIGIN);
    expect(videoRangeRes.headers.get("X-Request-Id")).toBeTruthy();

    // Save clinical draft with referralPathway -> Psychologist escalates needs_review
    const draftRes = await api(
      `/api/clinical/cases/${urgentAssessmentId}/draft`,
      {
        method: "POST",
        cookie: psycholCookie,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          result: "needs_review",
          referralPathway: "Second clinical opinion",
          notes: "Draft: clarifying Q10 safety phrasing with senior psychiatrist.",
        }),
      }
    );
    expect(draftRes.status).toBe(200);

    const escalateRes = await api(
      `/api/clinical/cases/${urgentAssessmentId}/sign`,
      {
        method: "POST",
        cookie: psycholCookie,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          result: "needs_review",
          referralPathway: "Second clinical opinion",
          notes: "Escalated to Consultant Psychiatrist for live Q10 safety review.",
          attested: true,
        }),
      }
    );
    expect(escalateRes.status).toBe(200);

    // Psychiatrist logs in with TOTP, verifies dossier preserves referral_pathway, signs Fit
    const psychCookie = await loginStaff(
      "psychiatrist@alethia-int.ng",
      staffPass,
      psychMfa.secret,
      "203.0.113.16"
    );

    const psychDossierRes = await api(
      `/api/clinical/cases/${urgentAssessmentId}`,
      { cookie: psychCookie }
    );
    expect(psychDossierRes.status).toBe(200);
    const psychDossier = (await psychDossierRes.json()) as {
      determinations: Array<{ result: string; referralPathway: string | null }>;
    };
    expect(psychDossier.determinations[0]?.result).toBe("needs_review");
    expect(psychDossier.determinations[0]?.referralPathway).toBe(
      "Second clinical opinion"
    );

    const signFitRes = await api(
      `/api/clinical/cases/${urgentAssessmentId}/sign`,
      {
        method: "POST",
        cookie: psychCookie,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          result: "fit",
          notes: "Cleared for duty after structured safety interview.",
          overrideJustification:
            "Officer clarified Pidgin/English translation during clinical interview and demonstrated full firearm safety compliance.",
          attested: true,
        }),
      }
    );
    expect(signFitRes.status).toBe(200);
    const signJson = (await signFitRes.json()) as {
      certificateNumber: string;
      certificateUrl: string;
      validUntilWAT: string;
    };
    expect(signJson.certificateNumber).toMatch(/^ALT-\d{4}-[0-9A-F]{16}$/);
    expect(signJson.validUntilWAT).toBeTruthy();

    // 5. Agency downloads PDF, blocked from photo/video
    const pdfRes = await api(signJson.certificateUrl, { cookie: agencyCookie });
    expect(pdfRes.status).toBe(200);
    expect(pdfRes.headers.get("Content-Type")).toBe("application/pdf");
    expect(pdfRes.headers.get("Content-Security-Policy")).toBe(
      "default-src 'none'; sandbox"
    );
    const pdfBytes = new Uint8Array(await pdfRes.arrayBuffer());
    expect(pdfBytes.slice(0, 5)).toEqual(
      new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d])
    );

    expect(
      (await api(dossier.assessment.photoUrl, { cookie: agencyCookie })).status
    ).toBe(403);
    expect(
      (await api(dossier.assessment.sessionVideoUrl, { cookie: agencyCookie }))
        .status
    ).toBe(403);

    // 6. Public /api/verify/:certId returns 'valid', Admin revokes, /api/verify/:certId returns 'revoked'
    const verifyValidRes = await api(
      `/api/verify/${signJson.certificateNumber}`,
      { ip: "203.0.113.17" }
    );
    expect(verifyValidRes.status).toBe(200);
    const verifyValidJson = (await verifyValidRes.json()) as {
      status: string;
      issuedOnWAT: string;
      validUntilWAT: string;
      serviceNumber: string;
    };
    expect(verifyValidJson.status).toBe("valid");
    expect(verifyValidJson.serviceNumber).toBe("NPF/2026/1001");
    expect(verifyValidJson.issuedOnWAT).toBeTruthy();
    expect(verifyValidJson.validUntilWAT).toBeTruthy();

    const revokeRes = await api(
      `/api/admin/certificates/${signJson.certificateNumber}/revoke`,
      {
        method: "POST",
        cookie: adminCookie,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          reason: "Administrative post-incident reassessment ordered",
        }),
      }
    );
    expect(revokeRes.status).toBe(200);

    const verifyRevokedRes = await api(
      `/api/verify/${signJson.certificateNumber}`,
      { ip: "203.0.113.18" }
    );
    expect(verifyRevokedRes.status).toBe(200);
    const verifyRevokedJson = (await verifyRevokedRes.json()) as {
      status: string;
      revokedOnWAT?: string;
    };
    expect(verifyRevokedJson.status).toBe("revoked");
    expect(verifyRevokedJson.revokedOnWAT).toBeTruthy();

    // 7. Verify clinical.case_read & file.read audit logs exist and full audit hash chain is intact
    const auditListRes = await api("/api/admin/audit?action=clinical.case_read", {
      cookie: adminCookie,
    });
    expect(auditListRes.status).toBe(200);
    const auditList = (await auditListRes.json()) as {
      items: Array<{ action: string; resourceId: string }>;
    };
    expect(
      auditList.items.some((e) => e.resourceId === urgentAssessmentId)
    ).toBe(true);

    const auditVerifyRes = await api("/api/admin/audit/verify", {
      cookie: adminCookie,
    });
    expect(auditVerifyRes.status).toBe(200);
    const chain = (await auditVerifyRes.json()) as {
      valid: boolean;
      checkedCount: number;
    };
    expect(chain.valid).toBe(true);
    expect(chain.checkedCount).toBeGreaterThan(15);
  }, 45_000);
});
