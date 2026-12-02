import {
  addDays,
  clinicalDraftRequestSchema,
  clinicalQueueQuerySchema,
  clinicalSignRequestSchema,
  formatDateWAT,
  uuidSchema,
  watDateKey,
} from "@alethia/shared";
import { Hono } from "hono";
import type { AppEnv } from "../../env";
import { getClientIp, handleRouteError } from "../../lib/http";
import { validateJson, validateQuery } from "../../lib/validation";
import { requireRole } from "../../middleware/auth";
import { AuditRepository } from "../../repositories/audit.repository";
import { ClinicalRepository } from "../../repositories/clinical.repository";
import { ClinicalPolicyService } from "../../services/clinicalPolicy";
import {
  generateCertificateNumber,
  hashClientIp,
  signCertificatePayload,
} from "../../services/crypto";
import { generateCertificatePdf } from "../../services/pdf";
import { R2StorageService } from "../../services/storage";

export const clinicalRoutes = new Hono<AppEnv>();

clinicalRoutes.use("*", requireRole("clinician"));

clinicalRoutes.get(
  "/queue",
  validateQuery(clinicalQueueQuerySchema),
  async (c) => {
    const ctx = c.get("tenantContext")!;
    const query = c.req.valid("query");
    const repo = new ClinicalRepository(c.env.DB);
    const policy = new ClinicalPolicyService(c.env);

    try {
      const result = await repo.listQueue(ctx, policy, query);
      return c.json(result);
    } catch (err) {
      return handleRouteError(c, err);
    }
  }
);

clinicalRoutes.get(
  "/completed",
  validateQuery(clinicalQueueQuerySchema),
  async (c) => {
    const ctx = c.get("tenantContext")!;
    const query = c.req.valid("query");
    const repo = new ClinicalRepository(c.env.DB);
    const policy = new ClinicalPolicyService(c.env);

    try {
      const result = await repo.listQueue(ctx, policy, {
        ...query,
        tab: "signed",
      });
      return c.json(result);
    } catch (err) {
      return handleRouteError(c, err);
    }
  }
);

clinicalRoutes.get("/cases/:id", async (c) => {
  const ctx = c.get("tenantContext")!;
  const parsedId = uuidSchema.safeParse(c.req.param("id"));
  if (!parsedId.success) {
    return c.json(
      { error: "Invalid assessment ID", requestId: c.get("requestId") },
      400
    );
  }

  const repo = new ClinicalRepository(c.env.DB);
  const policy = new ClinicalPolicyService(c.env);
  const auditRepo = new AuditRepository(c.env.DB);

  try {
    const dossier = await repo.getCaseById(ctx, policy, parsedId.data);
    await auditRepo.record({
      actorUserId: ctx.userId,
      actorRole: ctx.role,
      action: "clinical.case_read",
      resourceType: "assessment",
      resourceId: parsedId.data,
      ipHash: hashClientIp(getClientIp(c), c.env.IP_HASH_PEPPER),
      details: {
        clinicianType: ctx.clinicianType,
        tier: dossier.evaluation.tier,
      },
    });
    return c.json(dossier);
  } catch (err) {
    return handleRouteError(c, err);
  }
});

clinicalRoutes.post(
  "/cases/:id/draft",
  validateJson(clinicalDraftRequestSchema),
  async (c) => {
    const ctx = c.get("tenantContext")!;
    const parsedId = uuidSchema.safeParse(c.req.param("id"));
    if (!parsedId.success) {
      return c.json(
        { error: "Invalid assessment ID", requestId: c.get("requestId") },
        400
      );
    }

    const input = c.req.valid("json");
    const repo = new ClinicalRepository(c.env.DB);
    const policy = new ClinicalPolicyService(c.env);
    const auditRepo = new AuditRepository(c.env.DB);

    try {
      const draft = await repo.saveDraft(ctx, policy, parsedId.data, input);
      await auditRepo.record({
        actorUserId: ctx.userId,
        actorRole: ctx.role,
        action: "clinical.draft_saved",
        resourceType: "assessment",
        resourceId: parsedId.data,
        ipHash: hashClientIp(getClientIp(c), c.env.IP_HASH_PEPPER),
      });
      return c.json({ ok: true, determination: draft });
    } catch (err) {
      return handleRouteError(c, err);
    }
  }
);

clinicalRoutes.post(
  "/cases/:id/sign",
  validateJson(clinicalSignRequestSchema),
  async (c) => {
    const ctx = c.get("tenantContext")!;
    const requestId = c.get("requestId");
    const parsedId = uuidSchema.safeParse(c.req.param("id"));
    if (!parsedId.success) {
      return c.json({ error: "Invalid assessment ID", requestId }, 400);
    }

    const input = c.req.valid("json");
    const repo = new ClinicalRepository(c.env.DB);
    const policy = new ClinicalPolicyService(c.env);
    const storage = new R2StorageService(c.env.STORAGE);
    const auditRepo = new AuditRepository(c.env.DB);
    let uploadedCertKey: string | null = null;

    try {
      const prepared = await repo.prepareForSign(ctx, policy, parsedId.data);

      policy.assertCanSign({
        clinicianType: ctx.clinicianType,
        result: input.result,
        evaluation: prepared.evaluation,
        overrideJustification: input.overrideJustification,
      });

      const signedAt = new Date();
      const signedAtIso = signedAt.toISOString();
      const determinationId = crypto.randomUUID();
      const isFinal = input.result !== "needs_review";
      const issuesCertificate =
        input.result === "fit" || input.result === "fit_monitoring";

      let certificateNumber: string | null = null;
      let validUntilIso: string | null = null;
      let signatureB64: string | null = null;

      if (issuesCertificate) {
        const watYear = Number(watDateKey(signedAt).slice(0, 4));
        for (let attempt = 0; attempt < 5; attempt++) {
          const candidate = generateCertificateNumber(watYear);
          if (!(await repo.certificateNumberExists(candidate))) {
            certificateNumber = candidate;
            break;
          }
        }
        if (!certificateNumber) {
          throw new Error("Failed to allocate unique certificate number");
        }

        const validityDays = input.result === "fit" ? 365 : 180;
        validUntilIso = addDays(signedAt, validityDays).toISOString();

        signatureB64 = signCertificatePayload(
          {
            certificateNumber,
            assessmentId: prepared.assessment.id,
            officerServiceNumber: prepared.officer.serviceNumber,
            result: input.result,
            clinicianId: ctx.userId,
            signedAt: signedAtIso,
            validUntil: validUntilIso,
          },
          c.env
        );

        const pdfBytes = await generateCertificatePdf({
          certificateNumber,
          result: input.result as "fit" | "fit_monitoring",
          officerName: prepared.officer.fullName,
          serviceNumber: prepared.officer.serviceNumber,
          rank: prepared.officer.rank,
          assignmentTrack: prepared.officer.assignmentTrack as "field" | "desk",
          firearmAuthorized: prepared.officer.firearmAuthorized === 1,
          agencyName: prepared.agency.name,
          centerName: prepared.center.name,
          assessmentType: prepared.assessment.assessmentType,
          signedAtIso,
          validUntilIso,
          clinicianName: ctx.name,
          clinicianType: ctx.clinicianType!,
          licenseNumber: ctx.licenseNumber ?? "UNSPECIFIED",
          licensingBody:
            ctx.licensingBody ??
            (ctx.clinicianType === "psychiatrist" ? "MDCN" : "NACCP"),
          functionalLimitations: input.functionalLimitations?.trim() || null,
          signatureB64,
          publicAppUrl: c.env.PUBLIC_APP_URL,
        });

        uploadedCertKey = await storage.putObject(
          "certificates",
          "pdf",
          pdfBytes,
          "application/pdf"
        );
      }

      await repo.commitSign({
        determinationId,
        assessmentId: prepared.assessment.id,
        officerId: prepared.officer.id,
        clinicianId: ctx.userId,
        result: input.result,
        referralPathway: input.referralPathway ?? null,
        notes: input.notes.trim(),
        functionalLimitations: input.functionalLimitations?.trim() || null,
        overrideJustification: input.overrideJustification?.trim() || null,
        isFinal,
        signedAtIso,
        certificateNumber,
        certificateR2Key: uploadedCertKey,
        validUntilIso,
        signatureB64,
      });

      await auditRepo.record({
        actorUserId: ctx.userId,
        actorRole: ctx.role,
        action: isFinal ? "clinical.sign" : "clinical.needs_review",
        resourceType: "determination",
        resourceId: determinationId,
        ipHash: hashClientIp(getClientIp(c), c.env.IP_HASH_PEPPER),
        details: {
          assessmentId: prepared.assessment.id,
          result: input.result,
          certificateNumber,
          clinicianType: ctx.clinicianType,
        },
      });

      const obs = c.get("obs");
      if (obs) {
        await obs.track(
          "clinical.sign",
          { result: input.result, isFinal, tier: prepared.evaluation.tier },
          {
            source: "api",
            requestId,
            route: "/api/clinical/cases/:id/sign",
            userId: ctx.userId,
            role: ctx.role,
          }
        );
      }

      return c.json({
        ok: true,
        status: isFinal ? "reviewed" : "submitted",
        certificateNumber,
        certificateUrl: uploadedCertKey
          ? `/api/files/${uploadedCertKey}?download=1`
          : null,
        validUntil: validUntilIso,
        validUntilWAT: validUntilIso ? formatDateWAT(validUntilIso) : null,
        determination: {
          id: determinationId,
          result: input.result,
          isFinal,
          signedAt: signedAtIso,
        },
      });
    } catch (err) {
      if (uploadedCertKey) {
        await storage.deleteObject(uploadedCertKey).catch(() => undefined);
      }
      return handleRouteError(c, err);
    }
  }
);
