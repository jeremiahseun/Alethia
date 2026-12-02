import {
  CONSENT_NOTICE_TEXT,
  CURRENT_CONSENT_VERSION,
  formatDateTimeWAT,
  hardwareAlertRequestSchema,
  staffExitRequestSchema,
  stationAnswerRequestSchema,
  stationConsentRequestSchema,
  stationLanguageRequestSchema,
  stationSubmitRequestSchema,
  unlockPinRequestSchema,
  type LanguageCode,
} from "@alethia/shared";
import { Hono } from "hono";
import { getCookie } from "hono/cookie";
import type { AppEnv, StationContext } from "../../env";
import {
  STATION_COOKIE_NAME,
  getClientIp,
  handleRouteError,
  safeExecutionCtx,
} from "../../lib/http";
import { validateJson } from "../../lib/validation";
import { stationAuthMiddleware } from "../../middleware/auth";
import { AuditRepository } from "../../repositories/audit.repository";
import {
  StationRepository,
  type UnlockedAssessmentRecord,
} from "../../repositories/station.repository";
import {
  hashClientIp,
  randomTokenHex,
  scryptVerify,
  sha256Hex,
} from "../../services/crypto";
import {
  MAX_PHOTO_BYTES,
  MAX_VIDEO_BYTES,
  MAX_VOICE_BYTES,
  validateMagicBytes,
} from "../../services/magicBytes";
import { RateLimiterService } from "../../services/rateLimiter";
import { R2StorageService } from "../../services/storage";

export const stationRoutes = new Hono<AppEnv>();

async function requireUnlocked(
  stationRepo: StationRepository,
  station: StationContext,
  rawUnlock: string | undefined
): Promise<UnlockedAssessmentRecord | null> {
  if (!rawUnlock || rawUnlock.trim().length < 16) return null;
  return stationRepo.findUnlockedAssessment(
    station,
    sha256Hex(rawUnlock.trim())
  );
}

// Staff exit works both on registered stations and unregistered setup screens
stationRoutes.post(
  "/staff-exit",
  validateJson(staffExitRequestSchema),
  async (c) => {
    const requestId = c.get("requestId");
    const clientIp = getClientIp(c);
    const ipHash = hashClientIp(clientIp, c.env.IP_HASH_PEPPER);
    const stationRepo = new StationRepository(c.env.DB);
    const auditRepo = new AuditRepository(c.env.DB);
    const limiter = new RateLimiterService(c.env);

    const rawStationCookie = getCookie(c, STATION_COOKIE_NAME);
    const station = rawStationCookie
      ? await stationRepo.findWorkstationByTokenHash(sha256Hex(rawStationCookie))
      : null;

    const rateKey = station ? station.workstationId : `ip:${clientIp}`;
    const limit = await limiter.check("STAFF_EXIT", rateKey);
    if (!limit.allowed) {
      c.header("Retry-After", String(limit.retryAfterSec));
      return c.json(
        {
          error: "Too many incorrect staff exit codes. Please wait before trying again.",
          requestId,
        },
        429
      );
    }

    const { code } = c.req.valid("json");
    const candidateCenters = await stationRepo.findCentersForStaffExit(station);

    let matchedCenterId: string | null = null;
    for (const center of candidateCenters) {
      if (await scryptVerify(code, center.staffExitCodeHash)) {
        matchedCenterId = center.id;
        break;
      }
    }

    if (!matchedCenterId) {
      await limiter.recordFailure("STAFF_EXIT", rateKey);
      await auditRepo.record({
        actorUserId: null,
        actorRole: "station",
        action: "station.staff_exit_failed",
        resourceType: "workstation",
        resourceId: station?.workstationId ?? null,
        ipHash,
      });
      return c.json({ error: "Invalid staff exit code", requestId }, 401);
    }

    await limiter.reset("STAFF_EXIT", rateKey);
    if (station) {
      await stationRepo.detachActiveAssessmentForWorkstation(station.workstationId);
    }

    await auditRepo.record({
      actorUserId: null,
      actorRole: "station",
      action: "station.staff_exit",
      resourceType: "workstation",
      resourceId: station?.workstationId ?? matchedCenterId,
      ipHash,
      details: { centerId: matchedCenterId },
    });

    return c.json({ ok: true });
  }
);

stationRoutes.use("*", stationAuthMiddleware);

stationRoutes.get("/status", async (c) => {
  const station = c.get("stationContext")!;
  const stationRepo = new StationRepository(c.env.DB);
  const rawUnlock = c.req.header("x-station-unlock");
  const stepQuery = c.req.query("step")?.slice(0, 40) || undefined;

  const unlocked = await requireUnlocked(stationRepo, station, rawUnlock);
  const nowIso = new Date().toISOString();
  const heartbeatValue = JSON.stringify({
    lastSeenAt: nowIso,
    step: stepQuery ?? (unlocked ? unlocked.assessment.status : "standby"),
  });

  const execCtx = safeExecutionCtx(c);
  const putHeartbeat = c.env.HEARTBEATS.put(
    `ws:${station.workstationId}`,
    heartbeatValue,
    { expirationTtl: 120 }
  ).catch(() => undefined);

  if (execCtx) {
    execCtx.waitUntil(putHeartbeat);
  } else {
    await putHeartbeat;
  }

  if (!unlocked) {
    return c.json({
      registered: true,
      workstation: station,
      unlocked: false,
      assessment: null,
      questions: [],
      voicePrompts: [],
      consent: {
        version: CURRENT_CONSENT_VERSION,
        bodyText: CONSENT_NOTICE_TEXT,
      },
    });
  }

  const a = unlocked.assessment;
  const payload = await stationRepo.loadLocalizedTestPayload(
    a.id,
    a.language as LanguageCode,
    a.consentVersion
  );

  return c.json({
    registered: true,
    workstation: station,
    unlocked: true,
    assessment: {
      id: a.id,
      status: a.status,
      assessmentType: a.assessmentType,
      language: a.language,
      officerName: unlocked.officer.fullName,
      serviceNumber: unlocked.officer.serviceNumber,
      rank: unlocked.officer.rank,
      assignmentTrack: unlocked.officer.assignmentTrack,
      consentedAt: a.consentedAt,
      consentedAtWAT: a.consentedAt ? formatDateTimeWAT(a.consentedAt) : null,
      startedAt: a.startedAt,
      startedAtWAT: a.startedAt ? formatDateTimeWAT(a.startedAt) : null,
      photoCaptured: Boolean(a.photoKey),
      videoCaptured: Boolean(a.sessionVideoKey),
    },
    questions: payload.questions,
    voicePrompts: payload.voicePrompts,
    savedAnswers: payload.savedAnswers,
    savedVoiceRecordings: payload.savedVoiceRecordings,
    consent: payload.consent,
  });
});

stationRoutes.post(
  "/unlock-pin",
  validateJson(unlockPinRequestSchema),
  async (c) => {
    const station = c.get("stationContext")!;
    const requestId = c.get("requestId");
    const limiter = new RateLimiterService(c.env);
    const pinLimit = await limiter.check("PIN_STATION", station.workstationId);
    if (!pinLimit.allowed) {
      c.header("Retry-After", String(pinLimit.retryAfterSec));
      return c.json(
        {
          error: "Workstation temporarily locked due to incorrect PIN attempts.",
          requestId,
        },
        429
      );
    }

    const { pin } = c.req.valid("json");
    const pinHash = sha256Hex(pin);
    const unlockToken = randomTokenHex(32);
    const unlockHash = sha256Hex(unlockToken);
    const nowIso = new Date().toISOString();

    const stationRepo = new StationRepository(c.env.DB);
    const auditRepo = new AuditRepository(c.env.DB);
    const ipHash = hashClientIp(getClientIp(c), c.env.IP_HASH_PEPPER);

    const matched = await stationRepo.unlockByPin(
      station,
      pinHash,
      unlockHash,
      nowIso
    );

    if (!matched) {
      await limiter.recordFailure("PIN_STATION", station.workstationId);
      await auditRepo.record({
        actorUserId: null,
        actorRole: "station",
        action: "station.unlock_failed",
        resourceType: "workstation",
        resourceId: station.workstationId,
        ipHash,
        details: { centerId: station.centerId },
      });
      return c.json({ error: "Invalid or expired PIN", requestId }, 401);
    }

    await limiter.reset("PIN_STATION", station.workstationId);
    await auditRepo.record({
      actorUserId: null,
      actorRole: "station",
      action: "station.unlocked",
      resourceType: "assessment",
      resourceId: matched.assessment.id,
      ipHash,
      details: { workstationId: station.workstationId },
    });

    const payload = await stationRepo.loadLocalizedTestPayload(
      matched.assessment.id,
      matched.assessment.language as LanguageCode,
      matched.assessment.consentVersion
    );

    return c.json({
      unlockToken,
      assessmentId: matched.assessment.id,
      officer: {
        fullName: matched.officer.fullName,
        serviceNumber: matched.officer.serviceNumber,
        rank: matched.officer.rank,
        assignmentTrack: matched.officer.assignmentTrack,
      },
      language: matched.assessment.language,
      consent: payload.consent,
      questions: payload.questions,
      voicePrompts: payload.voicePrompts,
    });
  }
);

stationRoutes.post(
  "/language",
  validateJson(stationLanguageRequestSchema),
  async (c) => {
    const station = c.get("stationContext")!;
    const requestId = c.get("requestId");
    const stationRepo = new StationRepository(c.env.DB);
    const unlocked = await requireUnlocked(
      stationRepo,
      station,
      c.req.header("x-station-unlock")
    );
    if (!unlocked) {
      return c.json({ error: "Station unlock token required", requestId }, 401);
    }

    const { language } = c.req.valid("json");
    await stationRepo.updateLanguage(unlocked.assessment.id, language);
    const payload = await stationRepo.loadLocalizedTestPayload(
      unlocked.assessment.id,
      language,
      unlocked.assessment.consentVersion
    );

    return c.json({
      ok: true,
      language,
      questions: payload.questions,
      voicePrompts: payload.voicePrompts,
    });
  }
);

stationRoutes.post(
  "/consent",
  validateJson(stationConsentRequestSchema),
  async (c) => {
    const station = c.get("stationContext")!;
    const requestId = c.get("requestId");
    const stationRepo = new StationRepository(c.env.DB);
    const unlocked = await requireUnlocked(
      stationRepo,
      station,
      c.req.header("x-station-unlock")
    );
    if (!unlocked) {
      return c.json({ error: "Station unlock token required", requestId }, 401);
    }
    if (unlocked.assessment.status !== "checked_in") {
      return c.json(
        { error: "Consent can only be recorded prior to starting the assessment", requestId },
        409
      );
    }

    const { consentVersion, language } = c.req.valid("json");
    const nowIso = new Date().toISOString();

    try {
      await stationRepo.recordConsent(
        unlocked.assessment.id,
        consentVersion,
        language,
        nowIso
      );
      const auditRepo = new AuditRepository(c.env.DB);
      await auditRepo.record({
        actorUserId: null,
        actorRole: "station",
        action: "station.consented",
        resourceType: "assessment",
        resourceId: unlocked.assessment.id,
        ipHash: hashClientIp(getClientIp(c), c.env.IP_HASH_PEPPER),
        details: { consentVersion, language },
      });
      return c.json({ ok: true, consentVersion, consentedAt: nowIso });
    } catch (err) {
      return handleRouteError(c, err);
    }
  }
);

stationRoutes.post(
  "/hardware-alert",
  validateJson(hardwareAlertRequestSchema),
  async (c) => {
    const station = c.get("stationContext")!;
    const requestId = c.get("requestId");
    const stationRepo = new StationRepository(c.env.DB);
    const unlocked = await requireUnlocked(
      stationRepo,
      station,
      c.req.header("x-station-unlock")
    );
    if (!unlocked) {
      return c.json({ error: "Station unlock token required", requestId }, 401);
    }

    const { code, message } = c.req.valid("json");
    const nowIso = new Date().toISOString();
    await stationRepo.recordHardwareAlert(
      unlocked.assessment.id,
      code,
      message,
      nowIso
    );

    const auditRepo = new AuditRepository(c.env.DB);
    await auditRepo.record({
      actorUserId: null,
      actorRole: "station",
      action: "station.hardware_alert",
      resourceType: "assessment",
      resourceId: unlocked.assessment.id,
      ipHash: hashClientIp(getClientIp(c), c.env.IP_HASH_PEPPER),
      details: { code, workstationId: station.workstationId },
    });

    return c.json({ ok: true });
  }
);

stationRoutes.post("/not-me", async (c) => {
  const station = c.get("stationContext")!;
  const requestId = c.get("requestId");
  const stationRepo = new StationRepository(c.env.DB);
  const unlocked = await requireUnlocked(
    stationRepo,
    station,
    c.req.header("x-station-unlock")
  );
  if (!unlocked) {
    return c.json({ error: "Station unlock token required", requestId }, 401);
  }
  if (unlocked.assessment.status !== "checked_in") {
    return c.json(
      { error: "Identity mismatch can only be flagged during check-in", requestId },
      409
    );
  }

  const nowIso = new Date().toISOString();
  await stationRepo.reportNotMe(unlocked.assessment.id, nowIso);

  const auditRepo = new AuditRepository(c.env.DB);
  await auditRepo.record({
    actorUserId: null,
    actorRole: "station",
    action: "station.not_me",
    resourceType: "assessment",
    resourceId: unlocked.assessment.id,
    ipHash: hashClientIp(getClientIp(c), c.env.IP_HASH_PEPPER),
    details: { workstationId: station.workstationId },
  });

  return c.json({ ok: true });
});

stationRoutes.post("/photo", async (c) => {
  const station = c.get("stationContext")!;
  const requestId = c.get("requestId");
  const stationRepo = new StationRepository(c.env.DB);
  const unlocked = await requireUnlocked(
    stationRepo,
    station,
    c.req.header("x-station-unlock")
  );
  if (!unlocked) {
    return c.json({ error: "Station unlock token required", requestId }, 401);
  }
  if (unlocked.assessment.status !== "checked_in") {
    return c.json(
      { error: "Identity photo can only be captured or retaken prior to starting", requestId },
      409
    );
  }

  const formData = await c.req.formData();
  const entry = formData.get("file") ?? formData.get("photo");
  if (!entry || typeof entry === "string") {
    return c.json({ error: "JPEG photo file is required", requestId }, 400);
  }
  if (entry.size === 0) {
    return c.json({ error: "Uploaded file is empty.", requestId }, 400);
  }
  if (entry.size > MAX_PHOTO_BYTES) {
    return c.json({ error: "Photo exceeds 5 MB maximum size.", requestId }, 400);
  }

  const bytes = new Uint8Array(await entry.arrayBuffer());
  const storage = new R2StorageService(c.env.STORAGE);
  let uploadedKey: string | null = null;

  try {
    const validated = validateMagicBytes(bytes, "photo");
    uploadedKey = await storage.putObject(
      "photos",
      validated.ext,
      bytes,
      validated.mimeType
    );

    const oldPhotoKey = unlocked.assessment.photoKey;
    await stationRepo.updatePhotoKey(unlocked.assessment.id, uploadedKey);
    if (oldPhotoKey && oldPhotoKey !== uploadedKey) {
      await storage.deleteObject(oldPhotoKey);
    }

    const auditRepo = new AuditRepository(c.env.DB);
    await auditRepo.record({
      actorUserId: null,
      actorRole: "station",
      action: "station.photo_captured",
      resourceType: "assessment",
      resourceId: unlocked.assessment.id,
      ipHash: hashClientIp(getClientIp(c), c.env.IP_HASH_PEPPER),
      details: { byteSize: validated.byteSize },
    });

    return c.json({ ok: true, photoCaptured: true });
  } catch (err) {
    if (uploadedKey) {
      await storage.deleteObject(uploadedKey).catch(() => undefined);
    }
    return handleRouteError(c, err);
  }
});

stationRoutes.post("/start", async (c) => {
  const station = c.get("stationContext")!;
  const requestId = c.get("requestId");
  const stationRepo = new StationRepository(c.env.DB);
  const unlocked = await requireUnlocked(
    stationRepo,
    station,
    c.req.header("x-station-unlock")
  );
  if (!unlocked) {
    return c.json({ error: "Station unlock token required", requestId }, 401);
  }

  const a = unlocked.assessment;
  if (a.status !== "checked_in") {
    return c.json(
      { error: `Cannot start assessment in '${a.status}' status`, requestId },
      409
    );
  }
  if (!a.photoKey) {
    return c.json(
      { error: "Identity check-in photo must be captured before starting", requestId },
      400
    );
  }
  if (!a.consentedAt) {
    return c.json(
      { error: "NDPA confidentiality consent must be recorded before starting", requestId },
      400
    );
  }

  const nowIso = new Date().toISOString();
  await stationRepo.startAssessment(a.id, nowIso);

  const auditRepo = new AuditRepository(c.env.DB);
  await auditRepo.record({
    actorUserId: null,
    actorRole: "station",
    action: "station.started",
    resourceType: "assessment",
    resourceId: a.id,
    ipHash: hashClientIp(getClientIp(c), c.env.IP_HASH_PEPPER),
    details: { workstationId: station.workstationId },
  });

  return c.json({ ok: true, status: "in_progress", startedAt: nowIso });
});

stationRoutes.post(
  "/answer",
  validateJson(stationAnswerRequestSchema),
  async (c) => {
    const station = c.get("stationContext")!;
    const requestId = c.get("requestId");
    const stationRepo = new StationRepository(c.env.DB);
    const unlocked = await requireUnlocked(
      stationRepo,
      station,
      c.req.header("x-station-unlock")
    );
    if (!unlocked) {
      return c.json({ error: "Station unlock token required", requestId }, 401);
    }
    if (unlocked.assessment.status !== "in_progress") {
      return c.json(
        { error: "Assessment is not currently in progress", requestId },
        409
      );
    }

    const { questionId, answer, offsetSec } = c.req.valid("json");
    const nowIso = new Date().toISOString();
    try {
      await stationRepo.upsertAnswer(
        unlocked.assessment.id,
        questionId,
        answer,
        offsetSec ?? null,
        nowIso
      );
      return c.json({ ok: true, questionId, updatedAt: nowIso });
    } catch (err) {
      return handleRouteError(c, err);
    }
  }
);

stationRoutes.post("/voice", async (c) => {
  const station = c.get("stationContext")!;
  const requestId = c.get("requestId");
  const stationRepo = new StationRepository(c.env.DB);
  const unlocked = await requireUnlocked(
    stationRepo,
    station,
    c.req.header("x-station-unlock")
  );
  if (!unlocked) {
    return c.json({ error: "Station unlock token required", requestId }, 401);
  }
  if (unlocked.assessment.status !== "in_progress") {
    return c.json(
      { error: "Assessment must be in progress to upload voice responses", requestId },
      409
    );
  }

  const formData = await c.req.formData();
  const promptIdRaw = formData.get("promptId");
  const promptId = typeof promptIdRaw === "string" ? Number(promptIdRaw) : NaN;
  if (!Number.isInteger(promptId) || promptId < 1 || promptId > 20) {
    return c.json({ error: "Valid voice promptId is required", requestId }, 400);
  }

  const prompt = await stationRepo.findActiveVoicePrompt(promptId);
  if (!prompt) {
    return c.json({ error: "Unknown voice prompt", requestId }, 400);
  }

  const entry = formData.get("file");
  if (!entry || typeof entry === "string") {
    return c.json({ error: "Audio file is required", requestId }, 400);
  }
  if (entry.size === 0) {
    return c.json({ error: "Uploaded file is empty.", requestId }, 400);
  }
  if (entry.size > MAX_VOICE_BYTES) {
    return c.json(
      { error: "Voice recording exceeds 10 MB maximum size.", requestId },
      400
    );
  }

  const durationRaw = formData.get("durationSec");
  const durationSec =
    typeof durationRaw === "string" && durationRaw.trim() !== ""
      ? Math.max(0, Math.round(Number(durationRaw)))
      : null;

  const offsetRaw = formData.get("offsetSec");
  const offsetSec =
    typeof offsetRaw === "string" && offsetRaw.trim() !== ""
      ? Math.max(0, Math.round(Number(offsetRaw)))
      : null;

  const bytes = new Uint8Array(await entry.arrayBuffer());
  const storage = new R2StorageService(c.env.STORAGE);
  let uploadedKey: string | null = null;

  try {
    const validated = validateMagicBytes(bytes, "voice");
    const oldKey = await stationRepo.findExistingVoiceKey(
      unlocked.assessment.id,
      promptId
    );
    uploadedKey = await storage.putObject(
      "voice",
      validated.ext,
      bytes,
      validated.mimeType
    );

    const nowIso = new Date().toISOString();
    await stationRepo.upsertVoiceRecording({
      assessmentId: unlocked.assessment.id,
      promptId,
      r2Key: uploadedKey,
      mimeType: validated.mimeType,
      byteSize: validated.byteSize,
      durationSec: Number.isFinite(durationSec) ? durationSec : null,
      offsetSec: Number.isFinite(offsetSec) ? offsetSec : null,
      nowIso,
    });

    if (oldKey && oldKey !== uploadedKey) {
      await storage.deleteObject(oldKey);
    }

    return c.json({
      ok: true,
      promptId,
      byteSize: validated.byteSize,
    });
  } catch (err) {
    if (uploadedKey) {
      await storage.deleteObject(uploadedKey).catch(() => undefined);
    }
    return handleRouteError(c, err);
  }
});

stationRoutes.post("/video", async (c) => {
  const station = c.get("stationContext")!;
  const requestId = c.get("requestId");
  const stationRepo = new StationRepository(c.env.DB);
  const unlocked = await requireUnlocked(
    stationRepo,
    station,
    c.req.header("x-station-unlock")
  );
  if (!unlocked) {
    return c.json({ error: "Station unlock token required", requestId }, 401);
  }
  if (unlocked.assessment.status !== "in_progress") {
    return c.json(
      { error: "Assessment must be in progress to upload session video", requestId },
      409
    );
  }

  const formData = await c.req.formData();
  const entry = formData.get("file");
  if (!entry || typeof entry === "string") {
    return c.json({ error: "Video file is required", requestId }, 400);
  }
  if (entry.size === 0) {
    return c.json({ error: "Uploaded file is empty.", requestId }, 400);
  }
  if (entry.size > MAX_VIDEO_BYTES) {
    return c.json(
      { error: "Session video exceeds 50 MB maximum size.", requestId },
      400
    );
  }

  const durationRaw = formData.get("durationSec");
  const durationSec =
    typeof durationRaw === "string" && durationRaw.trim() !== ""
      ? Math.max(0, Math.round(Number(durationRaw)))
      : null;

  const bytes = new Uint8Array(await entry.arrayBuffer());
  const storage = new R2StorageService(c.env.STORAGE);
  let uploadedKey: string | null = null;

  try {
    const validated = validateMagicBytes(bytes, "video");
    const oldVideoKey = unlocked.assessment.sessionVideoKey;
    uploadedKey = await storage.putObject(
      "videos",
      validated.ext,
      bytes,
      validated.mimeType
    );

    await stationRepo.updateSessionVideo({
      assessmentId: unlocked.assessment.id,
      videoKey: uploadedKey,
      mimeType: validated.mimeType,
      durationSec: Number.isFinite(durationSec) ? durationSec : null,
    });

    if (oldVideoKey && oldVideoKey !== uploadedKey) {
      await storage.deleteObject(oldVideoKey);
    }

    const auditRepo = new AuditRepository(c.env.DB);
    await auditRepo.record({
      actorUserId: null,
      actorRole: "station",
      action: "station.video_uploaded",
      resourceType: "assessment",
      resourceId: unlocked.assessment.id,
      ipHash: hashClientIp(getClientIp(c), c.env.IP_HASH_PEPPER),
      details: { byteSize: validated.byteSize, mimeType: validated.mimeType },
    });

    return c.json({ ok: true, byteSize: validated.byteSize });
  } catch (err) {
    if (uploadedKey) {
      await storage.deleteObject(uploadedKey).catch(() => undefined);
    }
    return handleRouteError(c, err);
  }
});

stationRoutes.post(
  "/submit",
  validateJson(stationSubmitRequestSchema),
  async (c) => {
    const station = c.get("stationContext")!;
    const requestId = c.get("requestId");
    const stationRepo = new StationRepository(c.env.DB);
    const unlocked = await requireUnlocked(
      stationRepo,
      station,
      c.req.header("x-station-unlock")
    );
    if (!unlocked) {
      return c.json({ error: "Station unlock token required", requestId }, 401);
    }
    if (unlocked.assessment.status !== "in_progress") {
      return c.json(
        { error: "Assessment is not currently in progress", requestId },
        409
      );
    }

    const { timelineEvents, sessionVideoDurationSec } = c.req.valid("json");
    const nowIso = new Date().toISOString();

    try {
      await stationRepo.submitAssessment({
        assessmentId: unlocked.assessment.id,
        timelineEvents,
        sessionVideoDurationSec,
        nowIso,
      });

      const auditRepo = new AuditRepository(c.env.DB);
      await auditRepo.record({
        actorUserId: null,
        actorRole: "station",
        action: "station.submitted",
        resourceType: "assessment",
        resourceId: unlocked.assessment.id,
        ipHash: hashClientIp(getClientIp(c), c.env.IP_HASH_PEPPER),
        details: { workstationId: station.workstationId },
      });

      return c.json({
        ok: true,
        status: "submitted",
        submittedAt: nowIso,
        submittedAtWAT: formatDateTimeWAT(nowIso),
      });
    } catch (err) {
      return handleRouteError(c, err);
    }
  }
);
