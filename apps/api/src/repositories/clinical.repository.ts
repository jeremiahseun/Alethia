import {
  BASELINE_QUESTIONS,
  evaluateAssessment,
  formatDateTimeWAT,
  formatDateWAT,
  formatElapsedDuration,
  type ClinicalQuestion,
  type LanguageCode,
  type PriorityTier,
  type TimelineEvent,
} from "@alethia/shared";
import { and, asc, desc, eq, inArray, isNull, or } from "drizzle-orm";
import { createDb, type AppDb } from "../db/client";
import {
  agencies,
  answers,
  assessments,
  centers,
  determinations,
  officers,
  questions,
  users,
  voicePrompts,
  voiceRecordings,
} from "../db/schema";
import type { TenantContext } from "../env";
import type { ClinicalPolicyService } from "../services/clinicalPolicy";
import { RepositoryError } from "./agency.repository";

const TIER_ORDER: Record<PriorityTier, number> = {
  URGENT: 0,
  ELEVATED: 1,
  ROUTINE: 2,
};

function assertClinicianContext(ctx: TenantContext): string {
  if (ctx.role !== "clinician") {
    throw new RepositoryError(403, "Clinician access is required");
  }
  if (ctx.accountStatus !== "active") {
    throw new RepositoryError(
      403,
      "Clinician licence must be verified before reviewing cases"
    );
  }
  return ctx.userId;
}

function chunkArray<T>(items: readonly T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}

export class ClinicalRepository {
  private readonly db: AppDb;
  private readonly d1: D1Database;

  constructor(d1: D1Database) {
    this.d1 = d1;
    this.db = createDb(d1);
  }

  private async loadQuestionCatalog(): Promise<ClinicalQuestion[]> {
    const dbQuestions = await this.db
      .select()
      .from(questions)
      .where(eq(questions.active, 1))
      .orderBy(asc(questions.id));

    if (dbQuestions.length === 0) {
      return [...BASELINE_QUESTIONS];
    }

    const baseById = new Map(BASELINE_QUESTIONS.map((q) => [q.id, q]));
    return dbQuestions.map((row) => {
      const base = baseById.get(row.id);
      const translations = JSON.parse(row.translationsJson) as Record<
        LanguageCode,
        string
      >;
      return {
        id: row.id,
        slotCode: row.slotCode,
        domain: row.domain,
        questionType: row.questionType as "choice" | "text",
        direction: row.direction as "positive" | "negative",
        isCritical: row.isCritical === 1,
        criticalAnswer:
          (row.criticalAnswer as "Yes" | "Sometimes" | "No" | null) ?? null,
        pairGroup: row.pairGroup,
        riskFlagText: base?.riskFlagText ?? null,
        attentionText: base?.attentionText,
        translations,
      };
    });
  }

  async listQueue(
    ctx: TenantContext,
    policy: ClinicalPolicyService,
    query: {
      tab: "todo" | "signed";
      priority: "ALL" | "URGENT" | "ELEVATED" | "ROUTINE";
      search?: string;
      page: number;
      limit: number;
    }
  ) {
    const clinicianId = assertClinicianContext(ctx);
    const targetStatus = query.tab === "todo" ? "submitted" : "reviewed";

    const assignmentFilter = policy.strictClinicianAssignment
      ? eq(assessments.assignedClinicianId, clinicianId)
      : or(
          eq(assessments.assignedClinicianId, clinicianId),
          isNull(assessments.assignedClinicianId)
        );

    const rows = await this.db
      .select({
        assessment: assessments,
        officer: officers,
        agency: agencies,
        center: centers,
      })
      .from(assessments)
      .innerJoin(officers, eq(assessments.officerId, officers.id))
      .innerJoin(agencies, eq(officers.agencyId, agencies.id))
      .innerJoin(centers, eq(assessments.centerId, centers.id))
      .where(and(eq(assessments.status, targetStatus), assignmentFilter));

    if (rows.length === 0) {
      return {
        items: [],
        total: 0,
        page: query.page,
        limit: query.limit,
      };
    }

    const assessmentIds = rows.map((r) => r.assessment.id);
    const [catalog, answerRows, detRows] = await Promise.all([
      this.loadQuestionCatalog(),
      Promise.all(
        chunkArray(assessmentIds, 50).map((chunk) =>
          this.db
            .select()
            .from(answers)
            .where(inArray(answers.assessmentId, chunk))
        )
      ).then((parts) => parts.flat()),
      Promise.all(
        chunkArray(assessmentIds, 50).map((chunk) =>
          this.db
            .select()
            .from(determinations)
            .where(inArray(determinations.assessmentId, chunk))
            .orderBy(desc(determinations.signedAt))
        )
      ).then((parts) => parts.flat()),
    ]);

    const answersByAssessment = new Map<
      string,
      Array<{ questionId: number; answer: string }>
    >();
    for (const a of answerRows) {
      const list = answersByAssessment.get(a.assessmentId) ?? [];
      list.push({ questionId: a.questionId, answer: a.answer });
      answersByAssessment.set(a.assessmentId, list);
    }

    const latestDetByAssessment = new Map<
      string,
      typeof determinations.$inferSelect
    >();
    for (const det of detRows) {
      if (!latestDetByAssessment.has(det.assessmentId)) {
        latestDetByAssessment.set(det.assessmentId, det);
      }
    }

    const search = query.search?.trim().toLowerCase() ?? "";
    const now = new Date();

    const mapped = rows
      .map((r) => {
        const evalResult = evaluateAssessment(
          answersByAssessment.get(r.assessment.id) ?? [],
          catalog
        );
        const latestDet = latestDetByAssessment.get(r.assessment.id) ?? null;
        return {
          assessmentId: r.assessment.id,
          officerId: r.officer.id,
          officerName: r.officer.fullName,
          serviceNumber: r.officer.serviceNumber,
          rank: r.officer.rank,
          assignmentTrack: r.officer.assignmentTrack as "field" | "desk",
          firearmAuthorized: r.officer.firearmAuthorized === 1,
          agencyName: r.agency.name,
          agencyCode: r.agency.code,
          centerName: r.center.name,
          assessmentType: r.assessment.assessmentType,
          language: r.assessment.language,
          status: r.assessment.status,
          submittedAt: r.assessment.submittedAt,
          submittedAtWAT: r.assessment.submittedAt
            ? formatDateTimeWAT(r.assessment.submittedAt)
            : null,
          waitingDuration: r.assessment.submittedAt
            ? formatElapsedDuration(r.assessment.submittedAt, now)
            : "—",
          tier: evalResult.tier,
          highFlags: evalResult.highFlags,
          moderateFlags: evalResult.moderateFlags,
          totalScore: evalResult.totalScore,
          consistencyPct: evalResult.consistencyPct,
          criticalTriggers: evalResult.criticalTriggers,
          flagSummary: evalResult.flagSummary,
          hasNeedsReview:
            latestDet !== null &&
            latestDet.isFinal === 0 &&
            latestDet.attestedAt !== null &&
            latestDet.result === "needs_review",
          latestDetermination: latestDet
            ? {
                id: latestDet.id,
                result: latestDet.result,
                isFinal: latestDet.isFinal === 1,
                signedAt: latestDet.signedAt,
                signedAtWAT: formatDateTimeWAT(latestDet.signedAt),
                certificateNumber: latestDet.certificateNumber,
                certificateUrl: latestDet.certificateR2Key
                  ? `/api/files/${latestDet.certificateR2Key}?download=1`
                  : null,
                validUntilWAT: latestDet.validUntil
                  ? formatDateWAT(latestDet.validUntil)
                  : null,
                revokedAt: latestDet.revokedAt,
              }
            : null,
        };
      })
      .filter((item) => {
        if (query.priority !== "ALL" && item.tier !== query.priority) {
          return false;
        }
        if (search.length > 0) {
          const hay =
            `${item.officerName} ${item.serviceNumber} ${item.rank} ${item.agencyName}`.toLowerCase();
          if (!hay.includes(search)) return false;
        }
        return true;
      });

    if (query.tab === "todo") {
      mapped.sort((a, b) => {
        const tierDiff = TIER_ORDER[a.tier] - TIER_ORDER[b.tier];
        if (tierDiff !== 0) return tierDiff;
        const aTime = a.submittedAt ? new Date(a.submittedAt).getTime() : 0;
        const bTime = b.submittedAt ? new Date(b.submittedAt).getTime() : 0;
        return aTime - bTime; // Oldest waiting first
      });
    } else {
      mapped.sort((a, b) => {
        const aTime = a.latestDetermination?.signedAt
          ? new Date(a.latestDetermination.signedAt).getTime()
          : 0;
        const bTime = b.latestDetermination?.signedAt
          ? new Date(b.latestDetermination.signedAt).getTime()
          : 0;
        return bTime - aTime;
      });
    }

    const total = mapped.length;
    const start = (query.page - 1) * query.limit;
    const items = mapped.slice(start, start + query.limit);

    return {
      items,
      total,
      page: query.page,
      limit: query.limit,
    };
  }

  async getCaseById(
    ctx: TenantContext,
    policy: ClinicalPolicyService,
    assessmentId: string
  ) {
    const clinicianId = assertClinicianContext(ctx);

    const rows = await this.db
      .select({
        assessment: assessments,
        officer: officers,
        agency: agencies,
        center: centers,
      })
      .from(assessments)
      .innerJoin(officers, eq(assessments.officerId, officers.id))
      .innerJoin(agencies, eq(officers.agencyId, agencies.id))
      .innerJoin(centers, eq(assessments.centerId, centers.id))
      .where(eq(assessments.id, assessmentId))
      .limit(1);

    const found = rows[0];
    if (!found) {
      throw new RepositoryError(404, "Assessment case not found");
    }

    if (
      policy.strictClinicianAssignment &&
      found.assessment.assignedClinicianId !== clinicianId
    ) {
      throw new RepositoryError(403, "This case is assigned to another clinician");
    }

    const [catalog, answerRows, voiceRows, promptRows, detRows] =
      await Promise.all([
        this.loadQuestionCatalog(),
        this.db
          .select()
          .from(answers)
          .where(eq(answers.assessmentId, assessmentId))
          .orderBy(asc(answers.questionId)),
        this.db
          .select()
          .from(voiceRecordings)
          .where(eq(voiceRecordings.assessmentId, assessmentId))
          .orderBy(asc(voiceRecordings.promptId)),
        this.db.select().from(voicePrompts).orderBy(asc(voicePrompts.sortOrder)),
        this.db
          .select({
            det: determinations,
            clinicianName: users.name,
            clinicianType: users.clinicianType,
            licensingBody: users.licensingBody,
            licenseNumber: users.licenseNumber,
          })
          .from(determinations)
          .innerJoin(users, eq(determinations.clinicianId, users.id))
          .where(eq(determinations.assessmentId, assessmentId))
          .orderBy(desc(determinations.signedAt)),
      ]);

    const evaluation = evaluateAssessment(
      answerRows.map((a) => ({ questionId: a.questionId, answer: a.answer })),
      catalog
    );

    const promptMap = new Map(
      promptRows.map((p) => [
        p.id,
        JSON.parse(p.translationsJson) as Record<LanguageCode, string>,
      ])
    );

    const officerLang = (found.assessment.language as LanguageCode) || "en";
    const voiceList = voiceRows.map((v) => {
      const translations = promptMap.get(v.promptId);
      return {
        id: v.id,
        promptId: v.promptId,
        promptTextEn: translations?.en ?? `Voice prompt ${v.promptId}`,
        promptTextOfficerLang:
          translations?.[officerLang] ?? translations?.en ?? "",
        url: `/api/files/${v.r2Key}`,
        mimeType: v.mimeType,
        byteSize: v.byteSize,
        durationSec: v.durationSec,
        offsetSec: v.offsetSec,
      };
    });

    let timelineEvents: TimelineEvent[] = [];
    if (found.assessment.sessionTimelineJson) {
      try {
        timelineEvents = JSON.parse(
          found.assessment.sessionTimelineJson
        ) as TimelineEvent[];
      } catch {
        timelineEvents = [];
      }
    }

    const answerOffsets = new Map(
      answerRows.map((a) => [a.questionId, a.offsetSec])
    );

    return {
      assessment: {
        id: found.assessment.id,
        status: found.assessment.status,
        assessmentType: found.assessment.assessmentType,
        language: found.assessment.language,
        scheduledFor: found.assessment.scheduledFor,
        scheduledForWAT: formatDateTimeWAT(found.assessment.scheduledFor),
        checkedInAtWAT: found.assessment.checkedInAt
          ? formatDateTimeWAT(found.assessment.checkedInAt)
          : null,
        consentedAtWAT: found.assessment.consentedAt
          ? formatDateTimeWAT(found.assessment.consentedAt)
          : null,
        startedAtWAT: found.assessment.startedAt
          ? formatDateTimeWAT(found.assessment.startedAt)
          : null,
        submittedAt: found.assessment.submittedAt,
        submittedAtWAT: found.assessment.submittedAt
          ? formatDateTimeWAT(found.assessment.submittedAt)
          : null,
        waitingDuration: found.assessment.submittedAt
          ? formatElapsedDuration(found.assessment.submittedAt)
          : "—",
        photoUrl: found.assessment.photoKey
          ? `/api/files/${found.assessment.photoKey}`
          : null,
        sessionVideoUrl: found.assessment.sessionVideoKey
          ? `/api/files/${found.assessment.sessionVideoKey}`
          : null,
        sessionVideoMime: found.assessment.sessionVideoMime,
        sessionVideoDurationSec: found.assessment.sessionVideoDurationSec,
        timelineEvents,
      },
      officer: {
        id: found.officer.id,
        fullName: found.officer.fullName,
        serviceNumber: found.officer.serviceNumber,
        rank: found.officer.rank,
        assignmentTrack: found.officer.assignmentTrack as "field" | "desk",
        firearmAuthorized: found.officer.firearmAuthorized === 1,
      },
      agency: {
        id: found.agency.id,
        name: found.agency.name,
        code: found.agency.code,
      },
      center: {
        id: found.center.id,
        name: found.center.name,
        state: found.center.state,
      },
      evaluation: {
        ...evaluation,
        scoredAnswers: evaluation.scoredAnswers.map((s) => ({
          ...s,
          offsetSec: answerOffsets.get(s.questionId) ?? null,
        })),
      },
      voiceRecordings: voiceList,
      determinations: detRows.map((d) => ({
        id: d.det.id,
        result: d.det.result,
        referralPathway: d.det.referralPathway,
        notes: d.det.notes,
        functionalLimitations: d.det.functionalLimitations,
        overrideJustification: d.det.overrideJustification,
        isFinal: d.det.isFinal === 1,
        attestedAt: d.det.attestedAt,
        signedAt: d.det.signedAt,
        signedAtWAT: formatDateTimeWAT(d.det.signedAt),
        certificateNumber: d.det.certificateNumber,
        certificateUrl: d.det.certificateR2Key
          ? `/api/files/${d.det.certificateR2Key}?download=1`
          : null,
        validUntil: d.det.validUntil,
        validUntilWAT: d.det.validUntil ? formatDateWAT(d.det.validUntil) : null,
        revokedAt: d.det.revokedAt,
        revokedReason: d.det.revokedReason,
        clinicianName: d.clinicianName,
        clinicianType: d.clinicianType,
        licensingBody: d.licensingBody,
        licenseNumber: d.licenseNumber,
      })),
      policy: {
        clinicianType: ctx.clinicianType,
        canSignFit: policy.canSignFit(ctx.clinicianType),
        requiresOverrideJustification:
          policy.requiresOverrideJustification(evaluation),
      },
    };
  }

  async saveDraft(
    ctx: TenantContext,
    policy: ClinicalPolicyService,
    assessmentId: string,
    input: {
      result?: "fit" | "fit_monitoring" | "needs_review" | "unfit";
      referralPathway?: string | null;
      notes: string;
      functionalLimitations?: string | null;
    }
  ) {
    const clinicianId = assertClinicianContext(ctx);

    const rows = await this.db
      .select()
      .from(assessments)
      .where(eq(assessments.id, assessmentId))
      .limit(1);
    const assessment = rows[0];
    if (!assessment) {
      throw new RepositoryError(404, "Assessment not found");
    }
    if (
      policy.strictClinicianAssignment &&
      assessment.assignedClinicianId !== clinicianId
    ) {
      throw new RepositoryError(403, "Case is assigned to another clinician");
    }
    if (assessment.status !== "submitted") {
      throw new RepositoryError(
        409,
        "Draft notes can only be saved for submitted cases pending final sign-off."
      );
    }

    const existingDrafts = await this.db
      .select()
      .from(determinations)
      .where(
        and(
          eq(determinations.assessmentId, assessmentId),
          eq(determinations.clinicianId, clinicianId),
          eq(determinations.isFinal, 0),
          isNull(determinations.attestedAt)
        )
      )
      .limit(1);

    const nowIso = new Date().toISOString();
    const existing = existingDrafts[0];
    const draftId = existing?.id ?? crypto.randomUUID();
    const result = input.result ?? "needs_review";

    if (existing) {
      await this.db
        .update(determinations)
        .set({
          result,
          referralPathway: input.referralPathway ?? null,
          notes: input.notes.trim(),
          functionalLimitations: input.functionalLimitations ?? null,
          signedAt: nowIso,
        })
        .where(eq(determinations.id, draftId));
    } else {
      await this.db.insert(determinations).values({
        id: draftId,
        assessmentId,
        clinicianId,
        result,
        referralPathway: input.referralPathway ?? null,
        notes: input.notes.trim(),
        functionalLimitations: input.functionalLimitations ?? null,
        overrideJustification: null,
        attestedAt: null,
        isFinal: 0,
        signedAt: nowIso,
      });
    }

    return {
      id: draftId,
      assessmentId,
      result,
      referralPathway: input.referralPathway ?? null,
      notes: input.notes.trim(),
      functionalLimitations: input.functionalLimitations ?? null,
      isFinal: false,
      savedAt: nowIso,
    };
  }

  async prepareForSign(
    ctx: TenantContext,
    policy: ClinicalPolicyService,
    assessmentId: string
  ) {
    const clinicianId = assertClinicianContext(ctx);
    const rows = await this.db
      .select({
        assessment: assessments,
        officer: officers,
        agency: agencies,
        center: centers,
      })
      .from(assessments)
      .innerJoin(officers, eq(assessments.officerId, officers.id))
      .innerJoin(agencies, eq(officers.agencyId, agencies.id))
      .innerJoin(centers, eq(assessments.centerId, centers.id))
      .where(eq(assessments.id, assessmentId))
      .limit(1);

    const found = rows[0];
    if (!found) {
      throw new RepositoryError(404, "Assessment case not found");
    }
    if (
      policy.strictClinicianAssignment &&
      found.assessment.assignedClinicianId !== clinicianId
    ) {
      throw new RepositoryError(403, "Case is assigned to another clinician");
    }
    if (found.assessment.status !== "submitted") {
      throw new RepositoryError(
        409,
        `Cannot sign assessment in '${found.assessment.status}' status.`
      );
    }

    const [catalog, answerRows] = await Promise.all([
      this.loadQuestionCatalog(),
      this.db
        .select()
        .from(answers)
        .where(eq(answers.assessmentId, assessmentId)),
    ]);

    const evaluation = evaluateAssessment(
      answerRows.map((a) => ({ questionId: a.questionId, answer: a.answer })),
      catalog
    );

    return {
      assessment: found.assessment,
      officer: found.officer,
      agency: found.agency,
      center: found.center,
      evaluation,
    };
  }

  async certificateNumberExists(certNumber: string): Promise<boolean> {
    const rows = await this.db
      .select({ id: determinations.id })
      .from(determinations)
      .where(eq(determinations.certificateNumber, certNumber))
      .limit(1);
    return rows.length > 0;
  }

  async commitSign(params: {
    determinationId: string;
    assessmentId: string;
    officerId: string;
    clinicianId: string;
    result: "fit" | "fit_monitoring" | "needs_review" | "unfit";
    referralPathway: string | null;
    notes: string;
    functionalLimitations: string | null;
    overrideJustification: string | null;
    isFinal: boolean;
    signedAtIso: string;
    certificateNumber: string | null;
    certificateR2Key: string | null;
    validUntilIso: string | null;
    signatureB64: string | null;
  }): Promise<void> {
    const stmts: D1PreparedStatement[] = [];

    // Delete any unattested drafts by this clinician on this assessment once signed
    stmts.push(
      this.d1
        .prepare(
          `DELETE FROM determinations
           WHERE assessment_id = ? AND clinician_id = ? AND is_final = 0 AND attested_at IS NULL`
        )
        .bind(params.assessmentId, params.clinicianId)
    );

    // Supersede prior unrevoked fit / fit_monitoring certificates for this officer
    if (
      params.isFinal &&
      (params.result === "fit" || params.result === "fit_monitoring") &&
      params.certificateNumber
    ) {
      stmts.push(
        this.d1
          .prepare(
            `UPDATE determinations
             SET revoked_at = ?, revoked_by = ?, revoked_reason = ?
             WHERE assessment_id IN (SELECT id FROM assessments WHERE officer_id = ?)
               AND certificate_number IS NOT NULL
               AND revoked_at IS NULL`
          )
          .bind(
            params.signedAtIso,
            params.clinicianId,
            `Superseded by certificate ${params.certificateNumber}`,
            params.officerId
          )
      );
    }

    stmts.push(
      this.d1
        .prepare(
          `INSERT INTO determinations (
            id, assessment_id, clinician_id, result, referral_pathway, notes,
            functional_limitations, override_justification, attested_at, is_final,
            signed_at, certificate_number, certificate_r2_key, valid_until, signature_b64,
            revoked_at, revoked_by, revoked_reason
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, NULL)`
        )
        .bind(
          params.determinationId,
          params.assessmentId,
          params.clinicianId,
          params.result,
          params.referralPathway,
          params.notes,
          params.functionalLimitations,
          params.overrideJustification,
          params.signedAtIso,
          params.isFinal ? 1 : 0,
          params.signedAtIso,
          params.certificateNumber,
          params.certificateR2Key,
          params.validUntilIso,
          params.signatureB64
        )
    );

    if (params.isFinal) {
      stmts.push(
        this.d1
          .prepare(
            `UPDATE assessments SET status = 'reviewed' WHERE id = ? AND status = 'submitted'`
          )
          .bind(params.assessmentId)
      );
    }

    await this.d1.batch(stmts);
  }

  async canAccessMediaKey(
    ctx: TenantContext,
    policy: ClinicalPolicyService,
    folder: "photos" | "voice" | "videos" | "certificates",
    r2Key: string
  ): Promise<boolean> {
    const clinicianId = assertClinicianContext(ctx);
    let assessmentRow: { assignedClinicianId: string | null } | undefined;

    if (folder === "photos") {
      const rows = await this.db
        .select({ assignedClinicianId: assessments.assignedClinicianId })
        .from(assessments)
        .where(eq(assessments.photoKey, r2Key))
        .limit(1);
      assessmentRow = rows[0];
    } else if (folder === "videos") {
      const rows = await this.db
        .select({ assignedClinicianId: assessments.assignedClinicianId })
        .from(assessments)
        .where(eq(assessments.sessionVideoKey, r2Key))
        .limit(1);
      assessmentRow = rows[0];
    } else if (folder === "voice") {
      const rows = await this.db
        .select({ assignedClinicianId: assessments.assignedClinicianId })
        .from(voiceRecordings)
        .innerJoin(assessments, eq(voiceRecordings.assessmentId, assessments.id))
        .where(eq(voiceRecordings.r2Key, r2Key))
        .limit(1);
      assessmentRow = rows[0];
    } else {
      const rows = await this.db
        .select({ assignedClinicianId: assessments.assignedClinicianId })
        .from(determinations)
        .innerJoin(assessments, eq(determinations.assessmentId, assessments.id))
        .where(eq(determinations.certificateR2Key, r2Key))
        .limit(1);
      assessmentRow = rows[0];
    }

    if (!assessmentRow) return false;
    if (
      policy.strictClinicianAssignment &&
      assessmentRow.assignedClinicianId !== clinicianId
    ) {
      return false;
    }
    return true;
  }
}
