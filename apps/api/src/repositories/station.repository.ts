import {
  CONSENT_NOTICE_TEXT,
  CURRENT_CONSENT_VERSION,
  type LanguageCode,
  type TimelineEvent,
} from "@alethia/shared";
import { and, asc, eq, gt, inArray, isNull, or } from "drizzle-orm";
import { createDb, type AppDb } from "../db/client";
import {
  answers,
  assessments,
  centers,
  consentVersions,
  officers,
  questions,
  voicePrompts,
  voiceRecordings,
  workstations,
} from "../db/schema";
import type { StationContext } from "../env";
import { timingSafeEqualStrings } from "../services/crypto";
import { RepositoryError } from "./agency.repository";

export interface UnlockedAssessmentRecord {
  assessment: typeof assessments.$inferSelect;
  officer: typeof officers.$inferSelect;
}

export class StationRepository {
  private readonly db: AppDb;
  private readonly d1: D1Database;

  constructor(d1: D1Database) {
    this.d1 = d1;
    this.db = createDb(d1);
  }

  async findWorkstationByTokenHash(
    tokenHash: string
  ): Promise<(StationContext & { lastUsedAt: string | null }) | null> {
    const rows = await this.db
      .select({
        ws: workstations,
        center: centers,
      })
      .from(workstations)
      .innerJoin(centers, eq(workstations.centerId, centers.id))
      .where(
        and(
          eq(workstations.registrationTokenHash, tokenHash),
          isNull(workstations.revokedAt),
          eq(centers.isActive, 1)
        )
      )
      .limit(1);

    const first = rows[0];
    if (!first) return null;

    return {
      workstationId: first.ws.id,
      centerId: first.center.id,
      centerName: first.center.name,
      label: first.ws.label,
      lastUsedAt: first.ws.lastUsedAt,
    };
  }

  async touchWorkstation(workstationId: string, nowIso: string): Promise<void> {
    await this.db
      .update(workstations)
      .set({ lastUsedAt: nowIso })
      .where(eq(workstations.id, workstationId));
  }

  async findUnlockedAssessment(
    station: StationContext,
    unlockTokenHash: string
  ): Promise<UnlockedAssessmentRecord | null> {
    const rows = await this.db
      .select({
        assessment: assessments,
        officer: officers,
      })
      .from(assessments)
      .innerJoin(officers, eq(assessments.officerId, officers.id))
      .where(
        and(
          eq(assessments.workstationId, station.workstationId),
          eq(assessments.centerId, station.centerId),
          eq(assessments.unlockHash, unlockTokenHash),
          inArray(assessments.status, ["checked_in", "in_progress"])
        )
      )
      .limit(1);

    const found = rows[0];
    if (!found || !found.assessment.unlockHash) return null;

    if (!timingSafeEqualStrings(found.assessment.unlockHash, unlockTokenHash)) {
      return null;
    }

    return found;
  }

  async unlockByPin(
    station: StationContext,
    pinHash: string,
    unlockHash: string,
    nowIso: string
  ): Promise<UnlockedAssessmentRecord | null> {
    const candidates = await this.db
      .select({
        assessment: assessments,
        officer: officers,
      })
      .from(assessments)
      .innerJoin(officers, eq(assessments.officerId, officers.id))
      .where(
        and(
          eq(assessments.centerId, station.centerId),
          eq(assessments.status, "checked_in"),
          eq(assessments.pinHash, pinHash),
          gt(assessments.pinExpiresAt, nowIso),
          or(
            isNull(assessments.workstationId),
            eq(assessments.workstationId, station.workstationId)
          )
        )
      )
      .limit(1);

    const matched = candidates[0];
    if (!matched) return null;

    await this.db
      .update(assessments)
      .set({
        workstationId: station.workstationId,
        unlockHash,
      })
      .where(eq(assessments.id, matched.assessment.id));

    return {
      assessment: {
        ...matched.assessment,
        workstationId: station.workstationId,
        unlockHash,
      },
      officer: matched.officer,
    };
  }

  async loadLocalizedTestPayload(
    assessmentId: string,
    language: LanguageCode,
    consentVersion: string | null
  ) {
    const [questionRows, promptRows, savedAnswers, savedVoices, consentRows] =
      await Promise.all([
        this.db
          .select()
          .from(questions)
          .where(eq(questions.active, 1))
          .orderBy(asc(questions.id)),
        this.db
          .select()
          .from(voicePrompts)
          .where(eq(voicePrompts.active, 1))
          .orderBy(asc(voicePrompts.sortOrder)),
        this.db
          .select()
          .from(answers)
          .where(eq(answers.assessmentId, assessmentId)),
        this.db
          .select()
          .from(voiceRecordings)
          .where(eq(voiceRecordings.assessmentId, assessmentId)),
        this.db
          .select()
          .from(consentVersions)
          .where(
            eq(
              consentVersions.version,
              consentVersion ?? CURRENT_CONSENT_VERSION
            )
          )
          .limit(1),
      ]);

    const localizedQuestions = questionRows.map((q) => {
      const translations = JSON.parse(q.translationsJson) as Record<
        LanguageCode,
        string
      >;
      return {
        id: q.id,
        slotCode: q.slotCode,
        domain: q.domain,
        questionType: q.questionType as "choice" | "text",
        prompt: translations[language] ?? translations.en,
      };
    });

    const localizedPrompts = promptRows.map((p) => {
      const translations = JSON.parse(p.translationsJson) as Record<
        LanguageCode,
        string
      >;
      return {
        id: p.id,
        sortOrder: p.sortOrder,
        prompt: translations[language] ?? translations.en,
      };
    });

    const answerMap = savedAnswers.map((a) => ({
      questionId: a.questionId,
      answer: a.answer,
      offsetSec: a.offsetSec,
      updatedAt: a.updatedAt,
    }));

    const voiceMap = savedVoices.map((v) => ({
      promptId: v.promptId,
      byteSize: v.byteSize,
      durationSec: v.durationSec,
      offsetSec: v.offsetSec,
      recorded: true,
    }));

    const consent = consentRows[0] ?? {
      version: CURRENT_CONSENT_VERSION,
      bodyText: CONSENT_NOTICE_TEXT,
    };

    return {
      questions: localizedQuestions,
      voicePrompts: localizedPrompts,
      savedAnswers: answerMap,
      savedVoiceRecordings: voiceMap,
      consent: {
        version: consent.version,
        bodyText: consent.bodyText,
      },
    };
  }

  async updateLanguage(assessmentId: string, language: LanguageCode): Promise<void> {
    await this.db
      .update(assessments)
      .set({ language })
      .where(eq(assessments.id, assessmentId));
  }

  async recordConsent(
    assessmentId: string,
    consentVersion: string,
    language: LanguageCode,
    nowIso: string
  ): Promise<void> {
    const versionRows = await this.db
      .select({ version: consentVersions.version })
      .from(consentVersions)
      .where(eq(consentVersions.version, consentVersion))
      .limit(1);

    if (versionRows.length === 0) {
      throw new RepositoryError(400, "Unknown consent version");
    }

    await this.db
      .update(assessments)
      .set({
        consentVersion,
        consentedAt: nowIso,
        language,
      })
      .where(
        and(
          eq(assessments.id, assessmentId),
          eq(assessments.status, "checked_in")
        )
      );
  }

  async recordHardwareAlert(
    assessmentId: string,
    code: string,
    message: string,
    nowIso: string
  ): Promise<void> {
    await this.db
      .update(assessments)
      .set({
        alertCode: code,
        alertText: message.trim(),
        alertCreatedAt: nowIso,
      })
      .where(eq(assessments.id, assessmentId));
  }

  async reportNotMe(assessmentId: string, nowIso: string): Promise<void> {
    await this.db
      .update(assessments)
      .set({
        workstationId: null,
        unlockHash: null,
        alertCode: "NOT-ME",
        alertText: "Officer reported identity mismatch during station verification",
        alertCreatedAt: nowIso,
      })
      .where(
        and(
          eq(assessments.id, assessmentId),
          eq(assessments.status, "checked_in")
        )
      );
  }

  async updatePhotoKey(assessmentId: string, photoKey: string): Promise<void> {
    await this.db
      .update(assessments)
      .set({ photoKey })
      .where(
        and(
          eq(assessments.id, assessmentId),
          eq(assessments.status, "checked_in")
        )
      );
  }

  async startAssessment(assessmentId: string, nowIso: string): Promise<void> {
    await this.db
      .update(assessments)
      .set({
        status: "in_progress",
        startedAt: nowIso,
      })
      .where(
        and(
          eq(assessments.id, assessmentId),
          eq(assessments.status, "checked_in")
        )
      );
  }

  async upsertAnswer(
    assessmentId: string,
    questionId: number,
    answer: string,
    offsetSec: number | null,
    nowIso: string
  ): Promise<void> {
    const qRows = await this.db
      .select()
      .from(questions)
      .where(and(eq(questions.id, questionId), eq(questions.active, 1)))
      .limit(1);

    const question = qRows[0];
    if (!question) {
      throw new RepositoryError(400, "Unknown or inactive question ID");
    }

    if (
      question.questionType === "choice" &&
      answer !== "Yes" &&
      answer !== "Sometimes" &&
      answer !== "No"
    ) {
      throw new RepositoryError(
        400,
        "Choice questions require 'Yes', 'Sometimes', or 'No'."
      );
    }

    await this.d1
      .prepare(
        `INSERT INTO answers (id, assessment_id, question_id, answer, offset_sec, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(assessment_id, question_id)
         DO UPDATE SET
           answer = excluded.answer,
           offset_sec = excluded.offset_sec,
           updated_at = excluded.updated_at`
      )
      .bind(
        crypto.randomUUID(),
        assessmentId,
        questionId,
        answer.trim(),
        offsetSec,
        nowIso
      )
      .run();
  }

  async findActiveVoicePrompt(promptId: number) {
    const rows = await this.db
      .select()
      .from(voicePrompts)
      .where(and(eq(voicePrompts.id, promptId), eq(voicePrompts.active, 1)))
      .limit(1);
    return rows[0] ?? null;
  }

  async findExistingVoiceKey(
    assessmentId: string,
    promptId: number
  ): Promise<string | null> {
    const rows = await this.db
      .select({ r2Key: voiceRecordings.r2Key })
      .from(voiceRecordings)
      .where(
        and(
          eq(voiceRecordings.assessmentId, assessmentId),
          eq(voiceRecordings.promptId, promptId)
        )
      )
      .limit(1);
    return rows[0]?.r2Key ?? null;
  }

  async upsertVoiceRecording(params: {
    assessmentId: string;
    promptId: number;
    r2Key: string;
    mimeType: string;
    byteSize: number;
    durationSec: number | null;
    offsetSec: number | null;
    nowIso: string;
  }): Promise<void> {
    await this.d1
      .prepare(
        `INSERT INTO voice_recordings (
          id, assessment_id, prompt_id, r2_key, mime_type, byte_size, duration_sec, offset_sec, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(assessment_id, prompt_id)
        DO UPDATE SET
          r2_key = excluded.r2_key,
          mime_type = excluded.mime_type,
          byte_size = excluded.byte_size,
          duration_sec = excluded.duration_sec,
          offset_sec = excluded.offset_sec,
          created_at = excluded.created_at`
      )
      .bind(
        crypto.randomUUID(),
        params.assessmentId,
        params.promptId,
        params.r2Key,
        params.mimeType,
        params.byteSize,
        params.durationSec,
        params.offsetSec,
        params.nowIso
      )
      .run();
  }

  async updateSessionVideo(params: {
    assessmentId: string;
    videoKey: string;
    mimeType: string;
    durationSec: number | null;
  }): Promise<void> {
    await this.db
      .update(assessments)
      .set({
        sessionVideoKey: params.videoKey,
        sessionVideoMime: params.mimeType,
        sessionVideoDurationSec: params.durationSec,
      })
      .where(
        and(
          eq(assessments.id, params.assessmentId),
          eq(assessments.status, "in_progress")
        )
      );
  }

  async submitAssessment(params: {
    assessmentId: string;
    timelineEvents?: TimelineEvent[];
    sessionVideoDurationSec?: number;
    nowIso: string;
  }): Promise<void> {
    const [activeQuestions, activePrompts, savedAnswers, savedVoices] =
      await Promise.all([
        this.db
          .select({ id: questions.id })
          .from(questions)
          .where(eq(questions.active, 1)),
        this.db
          .select({ id: voicePrompts.id })
          .from(voicePrompts)
          .where(eq(voicePrompts.active, 1)),
        this.db
          .select({ questionId: answers.questionId })
          .from(answers)
          .where(eq(answers.assessmentId, params.assessmentId)),
        this.db
          .select({ promptId: voiceRecordings.promptId })
          .from(voiceRecordings)
          .where(eq(voiceRecordings.assessmentId, params.assessmentId)),
      ]);

    const answeredSet = new Set(savedAnswers.map((a) => a.questionId));
    const voiceSet = new Set(savedVoices.map((v) => v.promptId));

    const missingQuestions = activeQuestions
      .map((q) => q.id)
      .filter((id) => !answeredSet.has(id));
    const missingPrompts = activePrompts
      .map((p) => p.id)
      .filter((id) => !voiceSet.has(id));

    if (missingQuestions.length > 0 || missingPrompts.length > 0) {
      throw new RepositoryError(
        400,
        `Assessment incomplete: ${missingQuestions.length} question(s) and ${missingPrompts.length} voice recording(s) remaining.`
      );
    }

    const updateSet: {
      status: string;
      submittedAt: string;
      pinHash: null;
      pinExpiresAt: null;
      unlockHash: null;
      sessionTimelineJson?: string;
      sessionVideoDurationSec?: number;
    } = {
      status: "submitted",
      submittedAt: params.nowIso,
      pinHash: null,
      pinExpiresAt: null,
      unlockHash: null,
    };

    if (params.timelineEvents) {
      updateSet.sessionTimelineJson = JSON.stringify(params.timelineEvents);
    }
    if (params.sessionVideoDurationSec !== undefined) {
      updateSet.sessionVideoDurationSec = params.sessionVideoDurationSec;
    }

    await this.db
      .update(assessments)
      .set(updateSet)
      .where(
        and(
          eq(assessments.id, params.assessmentId),
          eq(assessments.status, "in_progress")
        )
      );
  }

  async findCentersForStaffExit(station: StationContext | null) {
    if (station) {
      return this.db
        .select()
        .from(centers)
        .where(and(eq(centers.id, station.centerId), eq(centers.isActive, 1)))
        .limit(1);
    }
    return this.db.select().from(centers).where(eq(centers.isActive, 1));
  }

  async detachActiveAssessmentForWorkstation(workstationId: string): Promise<void> {
    await this.db
      .update(assessments)
      .set({
        workstationId: null,
        unlockHash: null,
      })
      .where(
        and(
          eq(assessments.workstationId, workstationId),
          inArray(assessments.status, ["checked_in", "in_progress"])
        )
      );
  }
}
