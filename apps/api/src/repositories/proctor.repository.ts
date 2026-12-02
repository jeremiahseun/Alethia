import { formatDateTimeWAT, watDateKey, watDayBoundsUtc } from "@alethia/shared";
import { and, asc, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { createDb, type AppDb } from "../db/client";
import {
  agencies,
  answers,
  assessments,
  centers,
  officers,
  voiceRecordings,
  workstations,
} from "../db/schema";
import type { TenantContext } from "../env";
import { RepositoryError } from "./agency.repository";

export interface WorkstationHeartbeat {
  lastSeenAt: string;
  step?: string;
}

function assertCenterId(ctx: TenantContext): string {
  if (ctx.role !== "proctor" || !ctx.centerId) {
    throw new RepositoryError(403, "Proctor centre scope is required");
  }
  return ctx.centerId;
}

export class ProctorRepository {
  private readonly db: AppDb;
  private readonly d1: D1Database;

  constructor(d1: D1Database) {
    this.d1 = d1;
    this.db = createDb(d1);
  }

  async listCenterWorkstations(ctx: TenantContext) {
    const centerId = assertCenterId(ctx);
    return this.db
      .select()
      .from(workstations)
      .where(and(eq(workstations.centerId, centerId), isNull(workstations.revokedAt)))
      .orderBy(asc(workstations.label));
  }

  async getDashboard(
    ctx: TenantContext,
    query: { view: "today" | "missed"; search?: string },
    heartbeatMap: Map<string, WorkstationHeartbeat | null>
  ) {
    const centerId = assertCenterId(ctx);

    const [centerRows, stationRows, allCenterAssessments] = await Promise.all([
      this.db.select().from(centers).where(eq(centers.id, centerId)).limit(1),
      this.listCenterWorkstations(ctx),
      this.db
        .select({
          assessment: assessments,
          officer: officers,
          agencyName: agencies.name,
        })
        .from(assessments)
        .innerJoin(officers, eq(assessments.officerId, officers.id))
        .innerJoin(agencies, eq(officers.agencyId, agencies.id))
        .where(eq(assessments.centerId, centerId))
        .orderBy(asc(assessments.scheduledFor)),
    ]);

    const center = centerRows[0];
    if (!center) {
      throw new RepositoryError(404, "Centre not found");
    }

    const todayWatKey = watDateKey(new Date());
    const { startIso: todayStartIso, endIso: todayEndIso } = watDayBoundsUtc(todayWatKey);

    const activeIds = allCenterAssessments
      .filter(
        (r) =>
          r.assessment.status === "checked_in" ||
          r.assessment.status === "in_progress"
      )
      .map((r) => r.assessment.id);

    const answerCountMap = new Map<string, number>();
    const voiceCountMap = new Map<string, number>();

    if (activeIds.length > 0) {
      const [ansCounts, voiceCounts] = await Promise.all([
        this.db
          .select({
            assessmentId: answers.assessmentId,
            count: sql<number>`count(*)`,
          })
          .from(answers)
          .where(inArray(answers.assessmentId, activeIds))
          .groupBy(answers.assessmentId),
        this.db
          .select({
            assessmentId: voiceRecordings.assessmentId,
            count: sql<number>`count(*)`,
          })
          .from(voiceRecordings)
          .where(inArray(voiceRecordings.assessmentId, activeIds))
          .groupBy(voiceRecordings.assessmentId),
      ]);

      for (const r of ansCounts) answerCountMap.set(r.assessmentId, Number(r.count));
      for (const r of voiceCounts) voiceCountMap.set(r.assessmentId, Number(r.count));
    }

    const stationById = new Map(stationRows.map((s) => [s.id, s]));
    const activeByStation = new Map<
      string,
      { assessmentId: string; officerName: string; status: string }
    >();
    for (const r of allCenterAssessments) {
      if (
        r.assessment.workstationId &&
        (r.assessment.status === "checked_in" || r.assessment.status === "in_progress")
      ) {
        activeByStation.set(r.assessment.workstationId, {
          assessmentId: r.assessment.id,
          officerName: r.officer.fullName,
          status: r.assessment.status,
        });
      }
    }

    const search = query.search?.trim().toLowerCase() ?? "";

    const queue = allCenterAssessments
      .filter((r) => {
        const a = r.assessment;
        const inView =
          query.view === "missed"
            ? a.status === "scheduled" && a.scheduledFor < todayStartIso
            : (a.scheduledFor >= todayStartIso && a.scheduledFor < todayEndIso) ||
              a.status === "checked_in" ||
              a.status === "in_progress" ||
              (a.status === "submitted" &&
                a.submittedAt !== null &&
                a.submittedAt >= todayStartIso);

        if (!inView) return false;
        if (search.length > 0) {
          const hay =
            `${r.officer.fullName} ${r.officer.serviceNumber} ${r.officer.rank} ${r.agencyName}`.toLowerCase();
          if (!hay.includes(search)) return false;
        }
        return true;
      })
      .map((r) => {
        const a = r.assessment;
        const ws = a.workstationId ? stationById.get(a.workstationId) : undefined;
        return {
          assessmentId: a.id,
          officerId: r.officer.id,
          officerName: r.officer.fullName,
          serviceNumber: r.officer.serviceNumber,
          rank: r.officer.rank,
          agencyName: r.agencyName,
          assessmentType: a.assessmentType,
          status: a.status,
          scheduledFor: a.scheduledFor,
          scheduledForWAT: formatDateTimeWAT(a.scheduledFor),
          checkedInAtWAT: a.checkedInAt ? formatDateTimeWAT(a.checkedInAt) : null,
          pinExpiresAt: a.pinExpiresAt,
          pinExpiresAtWAT: a.pinExpiresAt ? formatDateTimeWAT(a.pinExpiresAt) : null,
          workstationLabel: ws?.label ?? null,
          hasAlert: Boolean(a.alertText),
        };
      });

    const alerts = allCenterAssessments
      .filter((r) => Boolean(r.assessment.alertText))
      .map((r) => ({
        assessmentId: r.assessment.id,
        officerName: r.officer.fullName,
        serviceNumber: r.officer.serviceNumber,
        workstationLabel: r.assessment.workstationId
          ? stationById.get(r.assessment.workstationId)?.label ?? null
          : null,
        alertCode: r.assessment.alertCode,
        alertText: r.assessment.alertText,
        alertCreatedAt: r.assessment.alertCreatedAt,
        alertCreatedAtWAT: r.assessment.alertCreatedAt
          ? formatDateTimeWAT(r.assessment.alertCreatedAt)
          : null,
      }));

    const workstationList = stationRows.map((ws) => {
      const hb = heartbeatMap.get(ws.id) ?? null;
      const active = activeByStation.get(ws.id) ?? null;
      return {
        id: ws.id,
        label: ws.label,
        registered: Boolean(ws.registrationTokenHash),
        registeredAt: ws.registeredAt,
        registeredAtWAT: ws.registeredAt ? formatDateTimeWAT(ws.registeredAt) : null,
        online: hb !== null,
        lastSeenAt: hb?.lastSeenAt ?? null,
        step: hb?.step ?? null,
        activeAssessmentId: active?.assessmentId ?? null,
        activeOfficerName: active?.officerName ?? null,
        activeStatus: active?.status ?? null,
      };
    });

    const liveProgress = allCenterAssessments
      .filter(
        (r) =>
          r.assessment.status === "checked_in" ||
          r.assessment.status === "in_progress"
      )
      .map((r) => ({
        assessmentId: r.assessment.id,
        officerName: r.officer.fullName,
        serviceNumber: r.officer.serviceNumber,
        workstationLabel: r.assessment.workstationId
          ? stationById.get(r.assessment.workstationId)?.label ?? "Unassigned"
          : "Awaiting PIN unlock",
        status: r.assessment.status,
        photoCaptured: Boolean(r.assessment.photoKey),
        consented: Boolean(r.assessment.consentedAt),
        answeredCount: answerCountMap.get(r.assessment.id) ?? 0,
        totalQuestions: 20,
        voiceCount: voiceCountMap.get(r.assessment.id) ?? 0,
        totalVoicePrompts: 3,
        checkedInAtWAT: r.assessment.checkedInAt
          ? formatDateTimeWAT(r.assessment.checkedInAt)
          : null,
        startedAtWAT: r.assessment.startedAt
          ? formatDateTimeWAT(r.assessment.startedAt)
          : null,
      }));

    return {
      center: {
        id: center.id,
        name: center.name,
        address: center.address,
        state: center.state,
      },
      view: query.view,
      queue,
      alerts,
      workstations: workstationList,
      liveProgress,
    };
  }

  async checkInAssessment(
    ctx: TenantContext,
    assessmentId: string,
    pinHash: string,
    pinExpiresAt: string
  ) {
    const centerId = assertCenterId(ctx);
    const rows = await this.db
      .select({
        assessment: assessments,
        officer: officers,
      })
      .from(assessments)
      .innerJoin(officers, eq(assessments.officerId, officers.id))
      .where(eq(assessments.id, assessmentId))
      .limit(1);

    const found = rows[0];
    if (!found) {
      throw new RepositoryError(404, "Assessment not found");
    }
    if (found.assessment.centerId !== centerId) {
      throw new RepositoryError(403, "Assessment is assigned to another centre");
    }
    if (found.assessment.status !== "scheduled") {
      throw new RepositoryError(
        409,
        `Cannot check in assessment in '${found.assessment.status}' status.`
      );
    }

    const nowIso = new Date().toISOString();
    await this.db
      .update(assessments)
      .set({
        status: "checked_in",
        pinHash,
        pinExpiresAt,
        checkedInAt: nowIso,
      })
      .where(and(eq(assessments.id, assessmentId), eq(assessments.centerId, centerId)));

    return {
      assessmentId,
      officerName: found.officer.fullName,
      serviceNumber: found.officer.serviceNumber,
      pinExpiresAt,
      pinExpiresAtWAT: formatDateTimeWAT(pinExpiresAt),
    };
  }

  async regeneratePin(
    ctx: TenantContext,
    assessmentId: string,
    pinHash: string,
    pinExpiresAt: string
  ) {
    const centerId = assertCenterId(ctx);
    const rows = await this.db
      .select()
      .from(assessments)
      .where(eq(assessments.id, assessmentId))
      .limit(1);

    const existing = rows[0];
    if (!existing) {
      throw new RepositoryError(404, "Assessment not found");
    }
    if (existing.centerId !== centerId) {
      throw new RepositoryError(403, "Assessment is assigned to another centre");
    }
    if (existing.status !== "checked_in") {
      throw new RepositoryError(
        409,
        "PIN can only be regenerated while officer is checked in prior to starting."
      );
    }

    await this.db
      .update(assessments)
      .set({
        pinHash,
        pinExpiresAt,
      })
      .where(and(eq(assessments.id, assessmentId), eq(assessments.centerId, centerId)));

    return {
      assessmentId,
      pinExpiresAt,
      pinExpiresAtWAT: formatDateTimeWAT(pinExpiresAt),
    };
  }

  async registerStationAndRevokeProctorSession(
    ctx: TenantContext,
    label: string,
    tokenHash: string
  ) {
    const centerId = assertCenterId(ctx);
    const normalizedLabel = label.trim().toUpperCase();
    const nowIso = new Date().toISOString();

    const existingRows = await this.db
      .select()
      .from(workstations)
      .where(
        and(
          eq(workstations.centerId, centerId),
          eq(workstations.label, normalizedLabel)
        )
      )
      .limit(1);

    const existing = existingRows[0];
    if (
      existing &&
      existing.revokedAt === null &&
      existing.registrationTokenHash !== null
    ) {
      throw new RepositoryError(
        409,
        `Workstation ${normalizedLabel} is already registered. Revoke it first before re-registering.`
      );
    }

    const workstationId = existing?.id ?? crypto.randomUUID();
    const batchStmts: D1PreparedStatement[] = [];

    if (existing) {
      batchStmts.push(
        this.d1
          .prepare(
            `UPDATE workstations
             SET registration_token_hash = ?, registered_by_user_id = ?,
                 registered_at = ?, last_used_at = ?, revoked_at = NULL
             WHERE id = ? AND center_id = ?`
          )
          .bind(tokenHash, ctx.userId, nowIso, nowIso, workstationId, centerId)
      );
    } else {
      batchStmts.push(
        this.d1
          .prepare(
            `INSERT INTO workstations (
              id, center_id, label, registration_token_hash, registered_by_user_id,
              registered_at, last_used_at, revoked_at, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?)`
          )
          .bind(
            workstationId,
            centerId,
            normalizedLabel,
            tokenHash,
            ctx.userId,
            nowIso,
            nowIso,
            nowIso
          )
      );
    }

    // Immediately revoke proctor session server-side inside the same batch
    batchStmts.push(
      this.d1
        .prepare(`DELETE FROM sessions WHERE token_hash = ?`)
        .bind(ctx.sessionTokenHash)
    );

    await this.d1.batch(batchStmts);

    return {
      workstationId,
      label: normalizedLabel,
      centerId,
      registeredAt: nowIso,
    };
  }

  async revokeStation(ctx: TenantContext, workstationId: string) {
    const centerId = assertCenterId(ctx);
    const rows = await this.db
      .select()
      .from(workstations)
      .where(eq(workstations.id, workstationId))
      .limit(1);

    const existing = rows[0];
    if (!existing) {
      throw new RepositoryError(404, "Workstation not found");
    }
    if (existing.centerId !== centerId) {
      throw new RepositoryError(403, "Workstation belongs to another centre");
    }

    const nowIso = new Date().toISOString();
    await this.d1.batch([
      this.d1
        .prepare(
          `UPDATE workstations
           SET registration_token_hash = NULL, revoked_at = ?
           WHERE id = ? AND center_id = ?`
        )
        .bind(nowIso, workstationId, centerId),
      this.d1
        .prepare(
          `UPDATE assessments
           SET workstation_id = NULL, unlock_hash = NULL
           WHERE workstation_id = ? AND center_id = ? AND status IN ('checked_in', 'in_progress')`
        )
        .bind(workstationId, centerId),
    ]);

    return {
      workstationId,
      label: existing.label,
      revokedAt: nowIso,
    };
  }

  async resolveAlert(ctx: TenantContext, assessmentId: string, notes: string) {
    const centerId = assertCenterId(ctx);
    const rows = await this.db
      .select()
      .from(assessments)
      .where(and(eq(assessments.id, assessmentId), isNotNull(assessments.alertText)))
      .limit(1);

    const existing = rows[0];
    if (!existing) {
      const checkExist = await this.db
        .select({ centerId: assessments.centerId })
        .from(assessments)
        .where(eq(assessments.id, assessmentId))
        .limit(1);
      if (!checkExist[0]) {
        throw new RepositoryError(404, "Assessment not found");
      }
      if (checkExist[0].centerId !== centerId) {
        throw new RepositoryError(403, "Assessment belongs to another centre");
      }
      throw new RepositoryError(409, "No active alert on this assessment");
    }

    if (existing.centerId !== centerId) {
      throw new RepositoryError(403, "Assessment belongs to another centre");
    }

    await this.db
      .update(assessments)
      .set({
        alertCode: null,
        alertText: null,
        alertCreatedAt: null,
        alertResolvedBy: ctx.userId,
        alertResolvedNotes: notes.trim(),
      })
      .where(and(eq(assessments.id, assessmentId), eq(assessments.centerId, centerId)));

    return { assessmentId, resolvedBy: ctx.userId };
  }
}
