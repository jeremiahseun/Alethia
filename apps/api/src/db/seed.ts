import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  BASELINE_QUESTIONS,
  CONSENT_NOTICE_TEXT,
  CURRENT_CONSENT_VERSION,
  VOICE_PROMPTS,
  addDays,
} from "@alethia/shared";
import * as OTPAuth from "otpauth";
import { getPlatformProxy } from "wrangler";
import type { Bindings } from "../env";
import { AuditRepository } from "../repositories/audit.repository";
import {
  encryptMfaSecret,
  generateRecoveryCodes,
  hashClientIp,
  normalizeRecoveryCode,
  scryptHash,
  sha256Hex,
  signCertificatePayload,
} from "../services/crypto";
import { generateCertificatePdf } from "../services/pdf";
import { R2StorageService } from "../services/storage";

if (process.env.ENVIRONMENT === "production") {
  throw new Error("Refusing to seed demo data when ENVIRONMENT=production");
}

// Valid minimal 1x1 JPEG (passes FF D8 FF magic-byte validation and renders in browsers)
const MINIMAL_JPEG_BYTES = new Uint8Array([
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

// Minimal EBML/WebM container bytes (starts with 1A 45 DF A3 EBML header + DocType "webm")
const MINIMAL_WEBM_BYTES = new Uint8Array([
  0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81, 0x01, 0x42, 0xf7, 0x81,
  0x01, 0x42, 0xf2, 0x81, 0x04, 0x42, 0xf3, 0x81, 0x08, 0x42, 0x82, 0x84,
  0x77, 0x65, 0x62, 0x6d, 0x42, 0x87, 0x81, 0x02, 0x42, 0x85, 0x81, 0x02,
  0x18, 0x53, 0x80, 0x67, 0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x10,
  0x1f, 0x43, 0xb6, 0x75, 0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x04,
  0xe7, 0x81, 0x00,
]);

function buildBaselineAnswers(
  overrides: Record<number, string> = {}
): Array<{ questionId: number; answer: string; offsetSec: number }> {
  return BASELINE_QUESTIONS.map((q, idx) => {
    const offsetSec = 15 + idx * 18;
    const override = overrides[q.id];
    if (override !== undefined) {
      return { questionId: q.id, answer: override, offsetSec };
    }
    if (q.questionType === "text") {
      return {
        questionId: q.id,
        answer: "I rest quietly at home, spend time with family, and review duty logs.",
        offsetSec,
      };
    }
    return {
      questionId: q.id,
      answer: q.direction === "positive" ? "Yes" : "No",
      offsetSec,
    };
  });
}

async function seed(): Promise<void> {
  const apiRoot = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    "../.."
  );
  const proxy = await getPlatformProxy<Bindings>({
    configPath: path.join(apiRoot, "wrangler.toml"),
    persist: { path: path.join(apiRoot, ".wrangler/state/v3") },
    remoteBindings: false,
  });

  try {
    const env = proxy.env;
    if (env.ENVIRONMENT === "production") {
      throw new Error("Refusing to seed demo data in production environment");
    }

    const db = env.DB;
    const storage = new R2StorageService(env.STORAGE);
    const mfaEncKey =
      env.MFA_ENCRYPTION_KEY && env.MFA_ENCRYPTION_KEY.length > 0
        ? env.MFA_ENCRYPTION_KEY
        : "0".repeat(64);
    const pepper = env.IP_HASH_PEPPER || "dev-local-pepper";
    const publicAppUrl = env.PUBLIC_APP_URL || "http://localhost:5173";

    // Ensure foreign keys and clean slate for non-audit tables
    await db.batch([
      db.prepare("DELETE FROM determinations"),
      db.prepare("DELETE FROM voice_recordings"),
      db.prepare("DELETE FROM answers"),
      db.prepare("DELETE FROM assessments"),
      db.prepare("DELETE FROM workstations"),
      db.prepare("DELETE FROM officers"),
      db.prepare("DELETE FROM mfa_recovery_codes"),
      db.prepare("DELETE FROM password_reset_tokens"),
      db.prepare("DELETE FROM invite_tokens"),
      db.prepare("DELETE FROM sessions"),
      db.prepare("DELETE FROM users"),
      db.prepare("DELETE FROM centers"),
      db.prepare("DELETE FROM agencies"),
      db.prepare("DELETE FROM consent_versions"),
      db.prepare("DELETE FROM voice_prompts"),
      db.prepare("DELETE FROM questions"),
      db.prepare("DELETE FROM system_errors"),
      db.prepare("DELETE FROM system_events"),
    ]);

    const now = new Date();
    const nowIso = now.toISOString();

    // 1. Catalog: Questions, Voice Prompts, Consent Version
    const catalogStmts: D1PreparedStatement[] = [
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
    ];
    await db.batch(catalogStmts);

    // 2. Agency & Centres
    const agencyId = "11111111-1111-4111-8111-111111111101";
    const ikejaCenterId = "22222222-2222-4222-8222-222222222201";
    const yabaCenterId = "22222222-2222-4222-8222-222222222202";

    const ikejaExitCode = "842910";
    const yabaExitCode = "731905";
    const [ikejaExitHash, yabaExitHash] = await Promise.all([
      scryptHash(ikejaExitCode),
      scryptHash(yabaExitCode),
    ]);

    await db.batch([
      db
        .prepare(
          `INSERT INTO agencies (id, name, code, service_type, state, is_active, created_at)
           VALUES (?, ?, ?, ?, ?, 1, ?)`
        )
        .bind(
          agencyId,
          "Lagos State Police Command",
          "NPF-LAG",
          "Law Enforcement",
          "Lagos",
          nowIso
        ),
      db
        .prepare(
          `INSERT INTO centers (id, name, address, state, staff_exit_code_hash, is_active, created_at)
           VALUES (?, ?, ?, ?, ?, 1, ?)`
        )
        .bind(
          ikejaCenterId,
          "Ikeja CBT Centre",
          "14 Oba Akran Avenue, Ikeja",
          "Lagos",
          ikejaExitHash,
          nowIso
        ),
      db
        .prepare(
          `INSERT INTO centers (id, name, address, state, staff_exit_code_hash, is_active, created_at)
           VALUES (?, ?, ?, ?, ?, 1, ?)`
        )
        .bind(
          yabaCenterId,
          "Yaba CBT Centre",
          "38 Herbert Macaulay Way, Yaba",
          "Lagos",
          yabaExitHash,
          nowIso
        ),
    ]);

    // 3. Staff Accounts
    const adminId = "33333333-3333-4333-8333-333333333301";
    const agencyUserId = "33333333-3333-4333-8333-333333333302";
    const psychiatristId = "33333333-3333-4333-8333-333333333303";
    const psychologistId = "33333333-3333-4333-8333-333333333304";
    const proctorIkejaId = "33333333-3333-4333-8333-333333333305";
    const proctorYabaId = "33333333-3333-4333-8333-333333333306";

    const passwords = {
      admin: "DevAdmin#2026!",
      agency: "DevAgency#2026!",
      psychiatrist: "DevPsych#2026!",
      psychologist: "DevPsychol#2026!",
      proctorIkeja: "DevProctor#2026!",
      proctorYaba: "DevProctor#2026!",
    };

    const [
      adminPassHash,
      agencyPassHash,
      psychPassHash,
      psycholPassHash,
      proctorIkejaPassHash,
      proctorYabaPassHash,
    ] = await Promise.all([
      scryptHash(passwords.admin),
      scryptHash(passwords.agency),
      scryptHash(passwords.psychiatrist),
      scryptHash(passwords.psychologist),
      scryptHash(passwords.proctorIkeja),
      scryptHash(passwords.proctorYaba),
    ]);

    // Deterministic dev TOTP secrets for MFA-enabled roles
    const mfaSecrets = {
      admin: new OTPAuth.Secret({ size: 20 }).base32,
      psychiatrist: "JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP",
      psychologist: "KRSXG5CTMVRXEZLUKRSXG5CTMVRXEZLU",
    };

    const recoveryCodes = {
      admin: generateRecoveryCodes(8),
      psychiatrist: generateRecoveryCodes(8),
      psychologist: generateRecoveryCodes(8),
    };

    const userStmts: D1PreparedStatement[] = [
      db
        .prepare(
          `INSERT INTO users (
            id, email, password_hash, role, clinician_type, name, agency_id, center_id,
            license_number, licensing_body, licence_verified_at, licence_verified_by,
            account_status, mfa_secret_enc, mfa_enabled, is_active, created_at, updated_at
          ) VALUES (?, ?, ?, 'admin', NULL, ?, NULL, NULL, NULL, NULL, NULL, NULL, 'active', ?, 1, 1, ?, ?)`
        )
        .bind(
          adminId,
          "admin@alethia.ng",
          adminPassHash,
          "Chidi Nwankwo (System Admin)",
          encryptMfaSecret(mfaSecrets.admin, mfaEncKey),
          nowIso,
          nowIso
        ),
      db
        .prepare(
          `INSERT INTO users (
            id, email, password_hash, role, clinician_type, name, agency_id, center_id,
            license_number, licensing_body, licence_verified_at, licence_verified_by,
            account_status, mfa_secret_enc, mfa_enabled, is_active, created_at, updated_at
          ) VALUES (?, ?, ?, 'agency', NULL, ?, ?, NULL, NULL, NULL, NULL, NULL, 'active', NULL, 0, 1, ?, ?)`
        )
        .bind(
          agencyUserId,
          "agency.lagos@alethia.ng",
          agencyPassHash,
          "CSP Folake Adeyemi",
          agencyId,
          nowIso,
          nowIso
        ),
      db
        .prepare(
          `INSERT INTO users (
            id, email, password_hash, role, clinician_type, name, agency_id, center_id,
            license_number, licensing_body, licence_verified_at, licence_verified_by,
            account_status, mfa_secret_enc, mfa_enabled, is_active, created_at, updated_at
          ) VALUES (?, ?, ?, 'clinician', 'psychiatrist', ?, NULL, NULL, ?, 'MDCN', ?, ?, 'active', ?, 1, 1, ?, ?)`
        )
        .bind(
          psychiatristId,
          "psychiatrist@alethia.ng",
          psychPassHash,
          "Dr. Ọláìtán Àjàyí",
          "MDCN/R/45120",
          nowIso,
          adminId,
          encryptMfaSecret(mfaSecrets.psychiatrist, mfaEncKey),
          nowIso,
          nowIso
        ),
      db
        .prepare(
          `INSERT INTO users (
            id, email, password_hash, role, clinician_type, name, agency_id, center_id,
            license_number, licensing_body, licence_verified_at, licence_verified_by,
            account_status, mfa_secret_enc, mfa_enabled, is_active, created_at, updated_at
          ) VALUES (?, ?, ?, 'clinician', 'psychologist', ?, NULL, NULL, ?, 'NACCP', ?, ?, 'active', ?, 1, 1, ?, ?)`
        )
        .bind(
          psychologistId,
          "psychologist@alethia.ng",
          psycholPassHash,
          "Dr. Tolu Bankole",
          "NACCP/2021/0881",
          nowIso,
          adminId,
          encryptMfaSecret(mfaSecrets.psychologist, mfaEncKey),
          nowIso,
          nowIso
        ),
      db
        .prepare(
          `INSERT INTO users (
            id, email, password_hash, role, clinician_type, name, agency_id, center_id,
            license_number, licensing_body, licence_verified_at, licence_verified_by,
            account_status, mfa_secret_enc, mfa_enabled, is_active, created_at, updated_at
          ) VALUES (?, ?, ?, 'proctor', NULL, ?, NULL, ?, NULL, NULL, NULL, NULL, 'active', NULL, 0, 1, ?, ?)`
        )
        .bind(
          proctorIkejaId,
          "proctor.ikeja@alethia.ng",
          proctorIkejaPassHash,
          "Kemi Olatunji (Ikeja Proctor)",
          ikejaCenterId,
          nowIso,
          nowIso
        ),
      db
        .prepare(
          `INSERT INTO users (
            id, email, password_hash, role, clinician_type, name, agency_id, center_id,
            license_number, licensing_body, licence_verified_at, licence_verified_by,
            account_status, mfa_secret_enc, mfa_enabled, is_active, created_at, updated_at
          ) VALUES (?, ?, ?, 'proctor', NULL, ?, NULL, ?, NULL, NULL, NULL, NULL, 'active', NULL, 0, 1, ?, ?)`
        )
        .bind(
          proctorYabaId,
          "proctor.yaba@alethia.ng",
          proctorYabaPassHash,
          "Sadiq Mohammed (Yaba Proctor)",
          yabaCenterId,
          nowIso,
          nowIso
        ),
    ];

    for (const [roleKey, userId] of [
      ["admin", adminId],
      ["psychiatrist", psychiatristId],
      ["psychologist", psychologistId],
    ] as const) {
      for (const code of recoveryCodes[roleKey]) {
        userStmts.push(
          db
            .prepare(
              `INSERT INTO mfa_recovery_codes (id, user_id, code_hash, used_at, created_at)
               VALUES (?, ?, ?, NULL, ?)`
            )
            .bind(
              crypto.randomUUID(),
              userId,
              sha256Hex(normalizeRecoveryCode(code)),
              nowIso
            )
        );
      }
    }
    await db.batch(userStmts);

    // 4. Workstations: Ikeja WS-01..WS-06 (6) & Yaba WS-01..WS-02 (2)
    const wsStmts: D1PreparedStatement[] = [];
    const ikejaWsIds: string[] = [];
    for (let i = 1; i <= 6; i++) {
      const wsId = `44444444-4444-4444-8444-44444444410${i}`;
      ikejaWsIds.push(wsId);
      const tokenHash =
        i <= 2 ? sha256Hex(`dev-ikeja-ws-0${i}-token`) : null;
      wsStmts.push(
        db
          .prepare(
            `INSERT INTO workstations (
              id, center_id, label, registration_token_hash, registered_by_user_id,
              registered_at, last_used_at, revoked_at, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?)`
          )
          .bind(
            wsId,
            ikejaCenterId,
            `WS-0${i}`,
            tokenHash,
            tokenHash ? proctorIkejaId : null,
            tokenHash ? nowIso : null,
            tokenHash ? nowIso : null,
            nowIso
          )
      );
    }

    for (let i = 1; i <= 2; i++) {
      const wsId = `44444444-4444-4444-8444-44444444420${i}`;
      const tokenHash = i === 1 ? sha256Hex("dev-yaba-ws-01-token") : null;
      wsStmts.push(
        db
          .prepare(
            `INSERT INTO workstations (
              id, center_id, label, registration_token_hash, registered_by_user_id,
              registered_at, last_used_at, revoked_at, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?)`
          )
          .bind(
            wsId,
            yabaCenterId,
            `WS-0${i}`,
            tokenHash,
            tokenHash ? proctorYabaId : null,
            tokenHash ? nowIso : null,
            tokenHash ? nowIso : null,
            nowIso
          )
      );
    }
    await db.batch(wsStmts);

    // 5. Officers (10 primary lifecycle officers + 2 missed bookings = 12 officers covering every state)
    const officerDefs = [
      {
        id: "55555555-5555-4555-8555-555555555501",
        fullName: "Insp. Adewale Ogunleye",
        serviceNumber: "NPF/2018/04412",
        rank: "Inspector",
        track: "field" as const,
        firearm: 1,
      },
      {
        id: "55555555-5555-4555-8555-555555555502",
        fullName: "Sgt. Chinedu Okafor",
        serviceNumber: "NPF/2019/05201",
        rank: "Sergeant",
        track: "field" as const,
        firearm: 1,
      },
      {
        id: "55555555-5555-4555-8555-555555555503",
        fullName: "Cpl. Hauwa Abdullahi",
        serviceNumber: "NPF/2020/06890",
        rank: "Corporal",
        track: "desk" as const,
        firearm: 0,
      },
      {
        id: "55555555-5555-4555-8555-555555555504",
        fullName: "Sgt. Tunde Babatunde",
        serviceNumber: "NPF/2017/03105",
        rank: "Sergeant",
        track: "field" as const,
        firearm: 1,
      },
      {
        id: "55555555-5555-4555-8555-555555555505",
        fullName: "Cpl. Ngozi Eze",
        serviceNumber: "NPF/2021/07743",
        rank: "Corporal",
        track: "field" as const,
        firearm: 1,
      },
      {
        id: "55555555-5555-4555-8555-555555555506",
        fullName: "Insp. Ibrahim Danjuma",
        serviceNumber: "NPF/2016/02218",
        rank: "Inspector",
        track: "field" as const,
        firearm: 1,
      },
      {
        id: "55555555-5555-4555-8555-555555555507",
        fullName: "Sgt. Olumide Adesanya",
        serviceNumber: "NPF/2020/06114",
        rank: "Sergeant",
        track: "field" as const,
        firearm: 1,
      },
      {
        id: "55555555-5555-4555-8555-555555555508",
        fullName: "Cpl. Fatima Bello",
        serviceNumber: "NPF/2022/08391",
        rank: "Corporal",
        track: "field" as const,
        firearm: 1,
      },
      {
        id: "55555555-5555-4555-8555-555555555509",
        fullName: "Const. Emeka Nwosu",
        serviceNumber: "NPF/2023/09512",
        rank: "Constable",
        track: "desk" as const,
        firearm: 0,
      },
      {
        id: "55555555-5555-4555-8555-555555555510",
        fullName: "Sgt. Kehinde Balogun",
        serviceNumber: "NPF/2019/05877",
        rank: "Sergeant",
        track: "field" as const,
        firearm: 1,
      },
      {
        id: "55555555-5555-4555-8555-555555555511",
        fullName: "Const. Amina Yusuf",
        serviceNumber: "NPF/2023/09804",
        rank: "Constable",
        track: "field" as const,
        firearm: 1,
      },
      {
        id: "55555555-5555-4555-8555-555555555512",
        fullName: "Cpl. Sunday Akpan",
        serviceNumber: "NPF/2021/07119",
        rank: "Corporal",
        track: "field" as const,
        firearm: 1,
      },
    ];

    await db.batch(
      officerDefs.map((o) =>
        db
          .prepare(
            `INSERT INTO officers (
              id, agency_id, full_name, service_number, rank,
              assignment_track, firearm_authorized, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .bind(
            o.id,
            agencyId,
            o.fullName,
            o.serviceNumber,
            o.rank,
            o.track,
            o.firearm,
            nowIso,
            nowIso
          )
      )
    );

    // Helper to create R2 sample media per completed/submitted assessment
    const createSampleMedia = async () => {
      const photoKey = await storage.putObject(
        "photos",
        "jpg",
        MINIMAL_JPEG_BYTES,
        "image/jpeg"
      );
      const videoKey = await storage.putObject(
        "videos",
        "webm",
        MINIMAL_WEBM_BYTES,
        "video/webm"
      );
      const voiceKeys = await Promise.all(
        VOICE_PROMPTS.map(async (vp) => ({
          promptId: vp.id,
          r2Key: await storage.putObject(
            "voice",
            "webm",
            MINIMAL_WEBM_BYTES,
            "audio/webm"
          ),
        }))
      );
      return { photoKey, videoKey, voiceKeys };
    };

    const insertAnswersAndVoices = async (
      assessmentId: string,
      answersList: Array<{ questionId: number; answer: string; offsetSec: number }>,
      voiceKeys: Array<{ promptId: number; r2Key: string }>
    ) => {
      const stmts: D1PreparedStatement[] = [
        ...answersList.map((a) =>
          db
            .prepare(
              `INSERT INTO answers (id, assessment_id, question_id, answer, offset_sec, updated_at)
               VALUES (?, ?, ?, ?, ?, ?)`
            )
            .bind(
              crypto.randomUUID(),
              assessmentId,
              a.questionId,
              a.answer,
              a.offsetSec,
              nowIso
            )
        ),
        ...voiceKeys.map((v, idx) =>
          db
            .prepare(
              `INSERT INTO voice_recordings (
                id, assessment_id, prompt_id, r2_key, mime_type, byte_size, duration_sec, offset_sec, created_at
              ) VALUES (?, ?, ?, ?, 'audio/webm', ?, ?, ?, ?)`
            )
            .bind(
              crypto.randomUUID(),
              assessmentId,
              v.promptId,
              v.r2Key,
              MINIMAL_WEBM_BYTES.byteLength,
              14 + idx * 4,
              380 + idx * 25,
              nowIso
            )
        ),
      ];
      await db.batch(stmts);
    };

    const insertCertDetermination = async (params: {
      officer: (typeof officerDefs)[number];
      assessmentId: string;
      centerName: string;
      certificateNumber: string;
      signedAt: Date;
      validUntil: Date;
      revokedAt?: string | null;
      revokedReason?: string | null;
      notes: string;
    }) => {
      const signedAtIso = params.signedAt.toISOString();
      const validUntilIso = params.validUntil.toISOString();
      const signatureB64 = signCertificatePayload(
        {
          certificateNumber: params.certificateNumber,
          assessmentId: params.assessmentId,
          officerServiceNumber: params.officer.serviceNumber,
          result: "fit",
          clinicianId: psychiatristId,
          signedAt: signedAtIso,
          validUntil: validUntilIso,
        },
        env
      );

      const pdfBytes = await generateCertificatePdf({
        certificateNumber: params.certificateNumber,
        result: "fit",
        officerName: params.officer.fullName,
        serviceNumber: params.officer.serviceNumber,
        rank: params.officer.rank,
        assignmentTrack: params.officer.track,
        firearmAuthorized: params.officer.firearm === 1,
        agencyName: "Lagos State Police Command",
        centerName: params.centerName,
        assessmentType: "initial",
        signedAtIso,
        validUntilIso,
        clinicianName: "Dr. Ọláìtán Àjàyí",
        clinicianType: "psychiatrist",
        licenseNumber: "MDCN/R/45120",
        licensingBody: "MDCN",
        functionalLimitations: null,
        signatureB64,
        publicAppUrl,
      });

      const certR2Key = await storage.putObject(
        "certificates",
        "pdf",
        pdfBytes,
        "application/pdf"
      );

      await db
        .prepare(
          `INSERT INTO determinations (
            id, assessment_id, clinician_id, result, referral_pathway, notes,
            functional_limitations, override_justification, attested_at, is_final,
            signed_at, certificate_number, certificate_r2_key, valid_until, signature_b64,
            revoked_at, revoked_by, revoked_reason
          ) VALUES (?, ?, ?, 'fit', NULL, ?, NULL, NULL, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .bind(
          crypto.randomUUID(),
          params.assessmentId,
          psychiatristId,
          params.notes,
          signedAtIso,
          signedAtIso,
          params.certificateNumber,
          certR2Key,
          validUntilIso,
          signatureB64,
          params.revokedAt ?? null,
          params.revokedAt ? adminId : null,
          params.revokedReason ?? null
        )
        .run();
    };

    // Assessment 1: Valid certificate (Fit)
    const a1Id = "66666666-6666-4666-8666-666666666601";
    const m1 = await createSampleMedia();
    const a1Signed = addDays(now, -25);
    await db
      .prepare(
        `INSERT INTO assessments (
          id, officer_id, center_id, workstation_id, assessment_type, language,
          scheduled_for, status, checked_in_at, consent_version, consented_at,
          started_at, submitted_at, photo_key, session_video_key, session_video_mime,
          session_video_duration_sec, session_timeline_json, created_at
        ) VALUES (?, ?, ?, ?, 'initial', 'en', ?, 'reviewed', ?, ?, ?, ?, ?, ?, ?, 'video/webm', 460, ?, ?)`
      )
      .bind(
        a1Id,
        officerDefs[0]!.id,
        ikejaCenterId,
        ikejaWsIds[0]!,
        addDays(now, -26).toISOString(),
        addDays(now, -26).toISOString(),
        CURRENT_CONSENT_VERSION,
        addDays(now, -26).toISOString(),
        addDays(now, -26).toISOString(),
        addDays(now, -26).toISOString(),
        m1.photoKey,
        m1.videoKey,
        JSON.stringify([{ offsetSec: 0, kind: "section", label: "Baseline started" }]),
        addDays(now, -30).toISOString()
      )
      .run();
    await insertAnswersAndVoices(a1Id, buildBaselineAnswers(), m1.voiceKeys);
    await insertCertDetermination({
      officer: officerDefs[0]!,
      assessmentId: a1Id,
      centerName: "Ikeja CBT Centre",
      certificateNumber: "ALT-2026-9F4A2C81E7D310B5",
      signedAt: a1Signed,
      validUntil: addDays(a1Signed, 365),
      notes: "Consistent baseline responses and calm vocal affect. Cleared for armed field duty.",
    });

    // Assessment 2: Fit expiring within 18 days
    const a2Id = "66666666-6666-4666-8666-666666666602";
    const m2 = await createSampleMedia();
    const a2Signed = addDays(now, -347);
    await db
      .prepare(
        `INSERT INTO assessments (
          id, officer_id, center_id, workstation_id, assessment_type, language,
          scheduled_for, status, checked_in_at, consent_version, consented_at,
          started_at, submitted_at, photo_key, session_video_key, session_video_mime,
          session_video_duration_sec, created_at
        ) VALUES (?, ?, ?, ?, 'renewal', 'en', ?, 'reviewed', ?, ?, ?, ?, ?, ?, ?, 'video/webm', 430, ?)`
      )
      .bind(
        a2Id,
        officerDefs[1]!.id,
        ikejaCenterId,
        ikejaWsIds[1]!,
        addDays(now, -348).toISOString(),
        addDays(now, -348).toISOString(),
        CURRENT_CONSENT_VERSION,
        addDays(now, -348).toISOString(),
        addDays(now, -348).toISOString(),
        addDays(now, -348).toISOString(),
        m2.photoKey,
        m2.videoKey,
        addDays(now, -350).toISOString()
      )
      .run();
    await insertAnswersAndVoices(a2Id, buildBaselineAnswers(), m2.voiceKeys);
    await insertCertDetermination({
      officer: officerDefs[1]!,
      assessmentId: a2Id,
      centerName: "Ikeja CBT Centre",
      certificateNumber: "ALT-2026-3C81E2B4A90F7712",
      signedAt: a2Signed,
      validUntil: addDays(now, 18),
      notes: "Renewal assessment cleared without clinical flags.",
    });

    // Assessment 3: Expired certificate
    const a3Id = "66666666-6666-4666-8666-666666666603";
    const m3 = await createSampleMedia();
    const a3Signed = addDays(now, -410);
    await db
      .prepare(
        `INSERT INTO assessments (
          id, officer_id, center_id, assessment_type, language,
          scheduled_for, status, checked_in_at, consent_version, consented_at,
          started_at, submitted_at, photo_key, session_video_key, session_video_mime,
          session_video_duration_sec, created_at
        ) VALUES (?, ?, ?, 'initial', 'ha', ?, 'reviewed', ?, ?, ?, ?, ?, ?, ?, 'video/webm', 410, ?)`
      )
      .bind(
        a3Id,
        officerDefs[2]!.id,
        yabaCenterId,
        addDays(now, -412).toISOString(),
        addDays(now, -412).toISOString(),
        CURRENT_CONSENT_VERSION,
        addDays(now, -412).toISOString(),
        addDays(now, -412).toISOString(),
        addDays(now, -412).toISOString(),
        m3.photoKey,
        m3.videoKey,
        addDays(now, -415).toISOString()
      )
      .run();
    await insertAnswersAndVoices(a3Id, buildBaselineAnswers(), m3.voiceKeys);
    await insertCertDetermination({
      officer: officerDefs[2]!,
      assessmentId: a3Id,
      centerName: "Yaba CBT Centre",
      certificateNumber: "ALT-2025-7B19D4E03A8C5521",
      signedAt: a3Signed,
      validUntil: addDays(now, -45),
      notes: "Desk-track psychological clearance completed in Hausa.",
    });

    // Assessment 4: Revoked certificate
    const a4Id = "66666666-6666-4666-8666-666666666604";
    const m4 = await createSampleMedia();
    const a4Signed = addDays(now, -60);
    await db
      .prepare(
        `INSERT INTO assessments (
          id, officer_id, center_id, assessment_type, language,
          scheduled_for, status, checked_in_at, consent_version, consented_at,
          started_at, submitted_at, photo_key, session_video_key, session_video_mime,
          session_video_duration_sec, created_at
        ) VALUES (?, ?, ?, 'initial', 'yo', ?, 'reviewed', ?, ?, ?, ?, ?, ?, ?, 'video/webm', 440, ?)`
      )
      .bind(
        a4Id,
        officerDefs[3]!.id,
        ikejaCenterId,
        addDays(now, -61).toISOString(),
        addDays(now, -61).toISOString(),
        CURRENT_CONSENT_VERSION,
        addDays(now, -61).toISOString(),
        addDays(now, -61).toISOString(),
        addDays(now, -61).toISOString(),
        m4.photoKey,
        m4.videoKey,
        addDays(now, -65).toISOString()
      )
      .run();
    await insertAnswersAndVoices(a4Id, buildBaselineAnswers(), m4.voiceKeys);
    await insertCertDetermination({
      officer: officerDefs[3]!,
      assessmentId: a4Id,
      centerName: "Ikeja CBT Centre",
      certificateNumber: "ALT-2026-5E92A1F0C47B8834",
      signedAt: a4Signed,
      validUntil: addDays(a4Signed, 365),
      revokedAt: addDays(now, -5).toISOString(),
      revokedReason: "Post-incident administrative review requested re-evaluation.",
      notes: "Initial clearance prior to mandatory post-incident reassessment.",
    });

    // Assessment 5: Unfit determination (referral pathway)
    const a5Id = "66666666-6666-4666-8666-666666666605";
    const m5 = await createSampleMedia();
    await db
      .prepare(
        `INSERT INTO assessments (
          id, officer_id, center_id, assessment_type, language,
          scheduled_for, status, checked_in_at, consent_version, consented_at,
          started_at, submitted_at, photo_key, session_video_key, session_video_mime,
          session_video_duration_sec, created_at
        ) VALUES (?, ?, ?, 'post_incident', 'ig', ?, 'reviewed', ?, ?, ?, ?, ?, ?, ?, 'video/webm', 520, ?)`
      )
      .bind(
        a5Id,
        officerDefs[4]!.id,
        ikejaCenterId,
        addDays(now, -10).toISOString(),
        addDays(now, -10).toISOString(),
        CURRENT_CONSENT_VERSION,
        addDays(now, -10).toISOString(),
        addDays(now, -10).toISOString(),
        addDays(now, -10).toISOString(),
        m5.photoKey,
        m5.videoKey,
        addDays(now, -12).toISOString()
      )
      .run();
    await insertAnswersAndVoices(
      a5Id,
      buildBaselineAnswers({ 9: "Yes", 13: "Yes", 20: "No" }),
      m5.voiceKeys
    );
    await db
      .prepare(
        `INSERT INTO determinations (
          id, assessment_id, clinician_id, result, referral_pathway, notes,
          functional_limitations, attested_at, is_final, signed_at
        ) VALUES (?, ?, ?, 'unfit', 'Clinical interview', ?, 'Temporary firearm stand-down during trauma care', ?, 1, ?)`
      )
      .bind(
        crypto.randomUUID(),
        a5Id,
        psychiatristId,
        "Acute post-incident sleep disruption and self-disclosed unreadiness. Confidential referral initiated.",
        addDays(now, -9).toISOString(),
        addDays(now, -9).toISOString()
      )
      .run();

    // Assessment 6: Submitted with prior needs_review (is_final=0) awaiting psychiatrist escalation
    const a6Id = "66666666-6666-4666-8666-666666666606";
    const m6 = await createSampleMedia();
    await db
      .prepare(
        `INSERT INTO assessments (
          id, officer_id, center_id, assessment_type, language,
          scheduled_for, status, checked_in_at, consent_version, consented_at,
          started_at, submitted_at, photo_key, session_video_key, session_video_mime,
          session_video_duration_sec, created_at
        ) VALUES (?, ?, ?, 'renewal', 'en', ?, 'submitted', ?, ?, ?, ?, ?, ?, ?, 'video/webm', 495, ?)`
      )
      .bind(
        a6Id,
        officerDefs[5]!.id,
        ikejaCenterId,
        addDays(now, -2).toISOString(),
        addDays(now, -2).toISOString(),
        CURRENT_CONSENT_VERSION,
        addDays(now, -2).toISOString(),
        addDays(now, -2).toISOString(),
        addDays(now, -2).toISOString(),
        m6.photoKey,
        m6.videoKey,
        addDays(now, -3).toISOString()
      )
      .run();
    await insertAnswersAndVoices(
      a6Id,
      buildBaselineAnswers({ 3: "Sometimes", 6: "Sometimes", 12: "No" }),
      m6.voiceKeys
    );
    await db
      .prepare(
        `INSERT INTO determinations (
          id, assessment_id, clinician_id, result, referral_pathway, notes,
          attested_at, is_final, signed_at
        ) VALUES (?, ?, ?, 'needs_review', 'Second clinical opinion', ?, ?, 0, ?)`
      )
      .bind(
        crypto.randomUUID(),
        a6Id,
        psychologistId,
        "Escalating to Consultant Psychiatrist for firearm clearance review following reported post-shift fatigue.",
        addDays(now, -1).toISOString(),
        addDays(now, -1).toISOString()
      )
      .run();

    // Assessment 7: Submitted URGENT (critical flags Q10 + Q13 + contradictory pair Q3/Q9)
    const a7Id = "66666666-6666-4666-8666-666666666607";
    const m7 = await createSampleMedia();
    await db
      .prepare(
        `INSERT INTO assessments (
          id, officer_id, center_id, assessment_type, language,
          scheduled_for, status, checked_in_at, consent_version, consented_at,
          started_at, submitted_at, photo_key, session_video_key, session_video_mime,
          session_video_duration_sec, session_timeline_json, created_at
        ) VALUES (?, ?, ?, 'post_incident', 'pcm', ?, 'submitted', ?, ?, ?, ?, ?, ?, ?, 'video/webm', 540, ?, ?)`
      )
      .bind(
        a7Id,
        officerDefs[6]!.id,
        ikejaCenterId,
        addDays(now, -1).toISOString(),
        addDays(now, -1).toISOString(),
        CURRENT_CONSENT_VERSION,
        addDays(now, -1).toISOString(),
        addDays(now, -1).toISOString(),
        new Date(now.getTime() - 4 * 3600_000).toISOString(),
        m7.photoKey,
        m7.videoKey,
        JSON.stringify([
          { offsetSec: 0, kind: "section", label: "Assessment started" },
          { offsetSec: 175, kind: "flagged", label: "Q10 firearms safety flag", questionId: 10 },
          { offsetSec: 230, kind: "flagged", label: "Q13 substance coping flag", questionId: 13 },
        ]),
        addDays(now, -2).toISOString()
      )
      .run();
    await insertAnswersAndVoices(
      a7Id,
      buildBaselineAnswers({ 9: "Yes", 10: "No", 13: "Yes" }),
      m7.voiceKeys
    );

    // Assessment 8: Submitted ELEVATED
    const a8Id = "66666666-6666-4666-8666-666666666608";
    const m8 = await createSampleMedia();
    await db
      .prepare(
        `INSERT INTO assessments (
          id, officer_id, center_id, assessment_type, language,
          scheduled_for, status, checked_in_at, consent_version, consented_at,
          started_at, submitted_at, photo_key, session_video_key, session_video_mime,
          session_video_duration_sec, created_at
        ) VALUES (?, ?, ?, 'initial', 'en', ?, 'submitted', ?, ?, ?, ?, ?, ?, ?, 'video/webm', 415, ?)`
      )
      .bind(
        a8Id,
        officerDefs[7]!.id,
        yabaCenterId,
        addDays(now, -1).toISOString(),
        addDays(now, -1).toISOString(),
        CURRENT_CONSENT_VERSION,
        addDays(now, -1).toISOString(),
        addDays(now, -1).toISOString(),
        new Date(now.getTime() - 3 * 3600_000).toISOString(),
        m8.photoKey,
        m8.videoKey,
        addDays(now, -2).toISOString()
      )
      .run();
    await insertAnswersAndVoices(
      a8Id,
      buildBaselineAnswers({ 2: "Sometimes", 6: "Sometimes", 15: "Sometimes" }),
      m8.voiceKeys
    );

    // Assessment 9: Submitted ROUTINE (clean)
    const a9Id = "66666666-6666-4666-8666-666666666609";
    const m9 = await createSampleMedia();
    await db
      .prepare(
        `INSERT INTO assessments (
          id, officer_id, center_id, assessment_type, language,
          scheduled_for, status, checked_in_at, consent_version, consented_at,
          started_at, submitted_at, photo_key, session_video_key, session_video_mime,
          session_video_duration_sec, created_at
        ) VALUES (?, ?, ?, 'initial', 'en', ?, 'submitted', ?, ?, ?, ?, ?, ?, ?, 'video/webm', 390, ?)`
      )
      .bind(
        a9Id,
        officerDefs[8]!.id,
        yabaCenterId,
        nowIso,
        nowIso,
        CURRENT_CONSENT_VERSION,
        nowIso,
        nowIso,
        new Date(now.getTime() - 45 * 60_000).toISOString(),
        m9.photoKey,
        m9.videoKey,
        addDays(now, -1).toISOString()
      )
      .run();
    await insertAnswersAndVoices(a9Id, buildBaselineAnswers(), m9.voiceKeys);

    // Assessment 10: Checked in today at Ikeja (ready for workstation PIN unlock)
    const a10Id = "66666666-6666-4666-8666-666666666610";
    const devStationPin = "482916";
    await db
      .prepare(
        `INSERT INTO assessments (
          id, officer_id, center_id, assessment_type, language,
          scheduled_for, status, pin_hash, pin_expires_at, checked_in_at, created_at
        ) VALUES (?, ?, ?, 'initial', 'en', ?, 'checked_in', ?, ?, ?, ?)`
      )
      .bind(
        a10Id,
        officerDefs[9]!.id,
        ikejaCenterId,
        nowIso,
        sha256Hex(devStationPin),
        new Date(now.getTime() + 120 * 60_000).toISOString(),
        nowIso,
        addDays(now, -1).toISOString()
      )
      .run();

    // Assessment 11 & 12: Missed bookings (past scheduled_for, still 'scheduled')
    await db.batch([
      db
        .prepare(
          `INSERT INTO assessments (
            id, officer_id, center_id, assessment_type, language,
            scheduled_for, status, created_at
          ) VALUES (?, ?, ?, 'initial', 'en', ?, 'scheduled', ?)`
        )
        .bind(
          "66666666-6666-4666-8666-666666666611",
          officerDefs[10]!.id,
          ikejaCenterId,
          addDays(now, -1).toISOString(),
          addDays(now, -3).toISOString()
        ),
      db
        .prepare(
          `INSERT INTO assessments (
            id, officer_id, center_id, assessment_type, language,
            scheduled_for, status, created_at
          ) VALUES (?, ?, ?, 'renewal', 'en', ?, 'scheduled', ?)`
        )
        .bind(
          "66666666-6666-4666-8666-666666666612",
          officerDefs[11]!.id,
          yabaCenterId,
          addDays(now, -2).toISOString(),
          addDays(now, -4).toISOString()
        ),
    ]);

    // Seed initial append-only audit log entry chained onto existing log head
    const auditRepo = new AuditRepository(db);
    await auditRepo.record({
      actorUserId: adminId,
      actorRole: "admin",
      action: "seed.dev_initialized",
      resourceType: "system",
      resourceId: "dev",
      ipHash: hashClientIp("127.0.0.1", pepper),
      details: {
        centers: 2,
        officers: officerDefs.length,
        assessments: 12,
      },
    });

    console.log("\n=== Alethia Dev Database & R2 Seeded Successfully ===");
    console.log(`Admin:        admin@alethia.ng          / ${passwords.admin}`);
    console.log(`  MFA Secret: ${mfaSecrets.admin}`);
    console.log(`  Recovery:   ${recoveryCodes.admin.join(", ")}`);
    console.log(`Agency:       agency.lagos@alethia.ng   / ${passwords.agency}`);
    console.log(`Psychiatrist: psychiatrist@alethia.ng   / ${passwords.psychiatrist}`);
    console.log(`  MFA Secret: ${mfaSecrets.psychiatrist}`);
    console.log(`  Recovery:   ${recoveryCodes.psychiatrist.join(", ")}`);
    console.log(`Psychologist: psychologist@alethia.ng   / ${passwords.psychologist}`);
    console.log(`  MFA Secret: ${mfaSecrets.psychologist}`);
    console.log(`  Recovery:   ${recoveryCodes.psychologist.join(", ")}`);
    console.log(`Proctor (Ikeja): proctor.ikeja@alethia.ng / ${passwords.proctorIkeja} (Exit code: ${ikejaExitCode})`);
    console.log(`Proctor (Yaba):  proctor.yaba@alethia.ng  / ${passwords.proctorYaba} (Exit code: ${yabaExitCode})`);
    console.log(`Checked-in Officer PIN (Ikeja): ${devStationPin}`);
    console.log("Sample Certificates for /verify:");
    console.log("  Valid:   ALT-2026-9F4A2C81E7D310B5");
    console.log("  Expiring:ALT-2026-3C81E2B4A90F7712");
    console.log("  Expired: ALT-2025-7B19D4E03A8C5521");
    console.log("  Revoked: ALT-2026-5E92A1F0C47B8834\n");
  } finally {
    await proxy.dispose();
  }
}

await seed();
