import {
  formatDateTimeWAT,
  formatDateWAT,
  watDateKey,
  watDayBoundsUtc,
  watWallClockToUtc,
  type AgencyOfficerRow,
} from "@alethia/shared";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { createDb, type AppDb } from "../db/client";
import {
  agencies,
  assessments,
  centers,
  determinations,
  officers,
  users,
  workstations,
} from "../db/schema";
import type { TenantContext } from "../env";

export class RepositoryError extends Error {
  readonly status: 400 | 403 | 404 | 409;

  constructor(status: 400 | 403 | 404 | 409, message: string) {
    super(message);
    this.name = "RepositoryError";
    this.status = status;
  }
}

function assertAgencyId(ctx: TenantContext): string {
  if (ctx.role !== "agency" || !ctx.agencyId) {
    throw new RepositoryError(403, "Agency scope is required");
  }
  return ctx.agencyId;
}

export class AgencyRepository {
  private readonly db: AppDb;
  private readonly d1: D1Database;

  constructor(d1: D1Database) {
    this.d1 = d1;
    this.db = createDb(d1);
  }

  private async loadAgencyRecord(agencyId: string) {
    const rows = await this.db
      .select()
      .from(agencies)
      .where(eq(agencies.id, agencyId))
      .limit(1);
    const agency = rows[0];
    if (!agency) {
      throw new RepositoryError(404, "Agency not found");
    }
    return agency;
  }

  private async buildAllOfficerRows(agencyId: string): Promise<AgencyOfficerRow[]> {
    const officerList = await this.db
      .select()
      .from(officers)
      .where(eq(officers.agencyId, agencyId))
      .orderBy(asc(officers.fullName));

    if (officerList.length === 0) return [];

    const assessmentRows = await this.db
      .select({
        assessment: assessments,
        centerName: centers.name,
      })
      .from(assessments)
      .innerJoin(officers, eq(assessments.officerId, officers.id))
      .innerJoin(centers, eq(assessments.centerId, centers.id))
      .where(eq(officers.agencyId, agencyId))
      .orderBy(desc(assessments.createdAt));

    const latestAssessmentByOfficer = new Map<
      string,
      { assessment: typeof assessments.$inferSelect; centerName: string }
    >();
    const assessmentIds: string[] = [];

    for (const row of assessmentRows) {
      assessmentIds.push(row.assessment.id);
      if (!latestAssessmentByOfficer.has(row.assessment.officerId)) {
        latestAssessmentByOfficer.set(row.assessment.officerId, row);
      }
    }

    const latestFinalDetByAssessment = new Map<
      string,
      typeof determinations.$inferSelect
    >();

    if (assessmentIds.length > 0) {
      const detRows = await this.db
        .select()
        .from(determinations)
        .where(
          and(
            inArray(determinations.assessmentId, assessmentIds),
            eq(determinations.isFinal, 1)
          )
        )
        .orderBy(desc(determinations.signedAt));

      for (const det of detRows) {
        if (!latestFinalDetByAssessment.has(det.assessmentId)) {
          latestFinalDetByAssessment.set(det.assessmentId, det);
        }
      }
    }

    const nowMs = Date.now();

    return officerList.map((officer): AgencyOfficerRow => {
      const latest = latestAssessmentByOfficer.get(officer.id);
      if (!latest) {
        return {
          id: officer.id,
          fullName: officer.fullName,
          serviceNumber: officer.serviceNumber,
          rank: officer.rank,
          assignmentTrack: officer.assignmentTrack as "field" | "desk",
          firearmAuthorized: officer.firearmAuthorized === 1,
          createdAt: officer.createdAt,
          displayCategory: "needs_booking",
          statusLabel: "Needs booking",
          detailLabel: "No assessment booked",
          latestAssessmentId: null,
          latestAssessmentStatus: null,
          latestDetermination: null,
          certificateNumber: null,
          certificateUrl: null,
          validUntil: null,
          expiresInDays: null,
        };
      }

      const a = latest.assessment;
      const det = latestFinalDetByAssessment.get(a.id) ?? null;

      if (a.status === "scheduled" || a.status === "checked_in" || a.status === "in_progress") {
        const statusLabel =
          a.status === "scheduled"
            ? "Booked"
            : a.status === "checked_in"
              ? "Checked in"
              : "In progress";
        return {
          id: officer.id,
          fullName: officer.fullName,
          serviceNumber: officer.serviceNumber,
          rank: officer.rank,
          assignmentTrack: officer.assignmentTrack as "field" | "desk",
          firearmAuthorized: officer.firearmAuthorized === 1,
          createdAt: officer.createdAt,
          displayCategory: "booked_or_testing",
          statusLabel,
          detailLabel: `${formatDateTimeWAT(a.scheduledFor)} · ${latest.centerName}`,
          latestAssessmentId: a.id,
          latestAssessmentStatus: a.status as AgencyOfficerRow["latestAssessmentStatus"],
          latestDetermination: null,
          certificateNumber: null,
          certificateUrl: null,
          validUntil: null,
          expiresInDays: null,
        };
      }

      if (a.status === "submitted") {
        return {
          id: officer.id,
          fullName: officer.fullName,
          serviceNumber: officer.serviceNumber,
          rank: officer.rank,
          assignmentTrack: officer.assignmentTrack as "field" | "desk",
          firearmAuthorized: officer.firearmAuthorized === 1,
          createdAt: officer.createdAt,
          displayCategory: "awaiting_result",
          statusLabel: "Awaiting clinical review",
          detailLabel: a.submittedAt
            ? `Submitted ${formatDateTimeWAT(a.submittedAt)}`
            : "Pending clinical review",
          latestAssessmentId: a.id,
          latestAssessmentStatus: "submitted",
          latestDetermination: null,
          certificateNumber: null,
          certificateUrl: null,
          validUntil: null,
          expiresInDays: null,
        };
      }

      // Reviewed
      if (det && (det.result === "fit" || det.result === "fit_monitoring")) {
        const certUrl = det.certificateR2Key
          ? `/api/files/${det.certificateR2Key}?download=1`
          : null;

        if (det.revokedAt) {
          return {
            id: officer.id,
            fullName: officer.fullName,
            serviceNumber: officer.serviceNumber,
            rank: officer.rank,
            assignmentTrack: officer.assignmentTrack as "field" | "desk",
            firearmAuthorized: officer.firearmAuthorized === 1,
            createdAt: officer.createdAt,
            displayCategory: "not_cleared",
            statusLabel: "Certificate revoked",
            detailLabel: `Revoked ${formatDateWAT(det.revokedAt)}`,
            latestAssessmentId: a.id,
            latestAssessmentStatus: "reviewed",
            latestDetermination: det.result as AgencyOfficerRow["latestDetermination"],
            certificateNumber: det.certificateNumber,
            certificateUrl: null,
            validUntil: det.validUntil,
            expiresInDays: null,
          };
        }

        const validMs = det.validUntil ? new Date(det.validUntil).getTime() : 0;
        const expiresInDays = det.validUntil
          ? Math.ceil((validMs - nowMs) / (24 * 60 * 60 * 1000))
          : null;

        if (expiresInDays !== null && expiresInDays < 0) {
          return {
            id: officer.id,
            fullName: officer.fullName,
            serviceNumber: officer.serviceNumber,
            rank: officer.rank,
            assignmentTrack: officer.assignmentTrack as "field" | "desk",
            firearmAuthorized: officer.firearmAuthorized === 1,
            createdAt: officer.createdAt,
            displayCategory: "needs_booking",
            statusLabel: "Expired — renewal due",
            detailLabel: `Expired ${formatDateWAT(det.validUntil)}`,
            latestAssessmentId: a.id,
            latestAssessmentStatus: "reviewed",
            latestDetermination: det.result as AgencyOfficerRow["latestDetermination"],
            certificateNumber: det.certificateNumber,
            certificateUrl: certUrl,
            validUntil: det.validUntil,
            expiresInDays,
          };
        }

        return {
          id: officer.id,
          fullName: officer.fullName,
          serviceNumber: officer.serviceNumber,
          rank: officer.rank,
          assignmentTrack: officer.assignmentTrack as "field" | "desk",
          firearmAuthorized: officer.firearmAuthorized === 1,
          createdAt: officer.createdAt,
          displayCategory: "fit",
          statusLabel:
            det.result === "fit" ? "Fit for duty" : "Fit (Monitoring)",
          detailLabel: det.validUntil
            ? `Valid until ${formatDateWAT(det.validUntil)}`
            : `Signed ${formatDateWAT(det.signedAt)}`,
          latestAssessmentId: a.id,
          latestAssessmentStatus: "reviewed",
          latestDetermination: det.result as AgencyOfficerRow["latestDetermination"],
          certificateNumber: det.certificateNumber,
          certificateUrl: certUrl,
          validUntil: det.validUntil,
          expiresInDays,
        };
      }

      return {
        id: officer.id,
        fullName: officer.fullName,
        serviceNumber: officer.serviceNumber,
        rank: officer.rank,
        assignmentTrack: officer.assignmentTrack as "field" | "desk",
        firearmAuthorized: officer.firearmAuthorized === 1,
        createdAt: officer.createdAt,
        displayCategory: "not_cleared",
        statusLabel: "Not cleared",
        detailLabel: "Confidential clinical referral initiated",
        latestAssessmentId: a.id,
        latestAssessmentStatus: "reviewed",
        latestDetermination: (det?.result ?? "unfit") as AgencyOfficerRow["latestDetermination"],
        certificateNumber: null,
        certificateUrl: null,
        validUntil: null,
        expiresInDays: null,
      };
    });
  }

  async getOverview(ctx: TenantContext) {
    const agencyId = assertAgencyId(ctx);
    const [agency, rows] = await Promise.all([
      this.loadAgencyRecord(agencyId),
      this.buildAllOfficerRows(agencyId),
    ]);

    let certifiedFit = 0;
    let expiringWithin30Days = 0;
    let pendingOrScheduled = 0;
    let notCleared = 0;
    let needsBooking = 0;

    for (const row of rows) {
      if (row.displayCategory === "fit") {
        certifiedFit++;
        if (row.expiresInDays !== null && row.expiresInDays <= 30) {
          expiringWithin30Days++;
        }
      } else if (
        row.displayCategory === "booked_or_testing" ||
        row.displayCategory === "awaiting_result"
      ) {
        pendingOrScheduled++;
      } else if (row.displayCategory === "not_cleared") {
        notCleared++;
      } else {
        needsBooking++;
      }
    }

    return {
      agency: {
        id: agency.id,
        name: agency.name,
        code: agency.code,
        serviceType: agency.serviceType,
        state: agency.state,
      },
      kpis: {
        totalOfficers: rows.length,
        certifiedFit,
        expiringWithin30Days,
        pendingOrScheduled,
        notCleared,
        needsBooking,
      },
    };
  }

  async listRoster(
    ctx: TenantContext,
    query: {
      search?: string;
      filter: "all" | "needs_booking" | "booked_or_testing" | "awaiting_result" | "fit" | "not_cleared";
      page: number;
      limit: number;
    }
  ) {
    const agencyId = assertAgencyId(ctx);
    const [agency, allRows] = await Promise.all([
      this.loadAgencyRecord(agencyId),
      this.buildAllOfficerRows(agencyId),
    ]);

    const search = query.search?.trim().toLowerCase() ?? "";
    const filtered = allRows.filter((row) => {
      if (query.filter !== "all" && row.displayCategory !== query.filter) {
        return false;
      }
      if (search.length > 0) {
        const hay =
          `${row.fullName} ${row.serviceNumber} ${row.rank}`.toLowerCase();
        if (!hay.includes(search)) return false;
      }
      return true;
    });

    const total = filtered.length;
    const start = (query.page - 1) * query.limit;
    const items = filtered.slice(start, start + query.limit);

    return {
      agency: {
        id: agency.id,
        name: agency.name,
        code: agency.code,
        serviceType: agency.serviceType,
        state: agency.state,
      },
      items,
      total,
      page: query.page,
      limit: query.limit,
    };
  }

  async createOfficer(
    ctx: TenantContext,
    input: {
      fullName: string;
      serviceNumber: string;
      rank: string;
      assignmentTrack: "field" | "desk";
      firearmAuthorized: boolean;
    }
  ) {
    const agencyId = assertAgencyId(ctx);
    const serviceNumber = input.serviceNumber.trim().toUpperCase();

    const existing = await this.db
      .select({ id: officers.id })
      .from(officers)
      .where(
        and(
          eq(officers.agencyId, agencyId),
          eq(officers.serviceNumber, serviceNumber)
        )
      )
      .limit(1);

    if (existing.length > 0) {
      throw new RepositoryError(
        409,
        `Service number ${serviceNumber} already exists in this agency roster.`
      );
    }

    const id = crypto.randomUUID();
    const nowIso = new Date().toISOString();

    await this.db.insert(officers).values({
      id,
      agencyId,
      fullName: input.fullName.trim(),
      serviceNumber,
      rank: input.rank.trim(),
      assignmentTrack: input.assignmentTrack,
      firearmAuthorized: input.firearmAuthorized ? 1 : 0,
      createdAt: nowIso,
      updatedAt: nowIso,
    });

    return {
      id,
      agencyId,
      fullName: input.fullName.trim(),
      serviceNumber,
      rank: input.rank.trim(),
      assignmentTrack: input.assignmentTrack,
      firearmAuthorized: input.firearmAuthorized,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
  }

  async updateOfficer(
    ctx: TenantContext,
    officerId: string,
    input: {
      fullName?: string;
      serviceNumber?: string;
      rank?: string;
      assignmentTrack?: "field" | "desk";
      firearmAuthorized?: boolean;
    }
  ) {
    const agencyId = assertAgencyId(ctx);
    const found = await this.db
      .select()
      .from(officers)
      .where(eq(officers.id, officerId))
      .limit(1);

    const existing = found[0];
    if (!existing) {
      throw new RepositoryError(404, "Officer not found");
    }
    if (existing.agencyId !== agencyId) {
      throw new RepositoryError(403, "You do not have access to this officer");
    }

    const nextServiceNumber = input.serviceNumber
      ? input.serviceNumber.trim().toUpperCase()
      : existing.serviceNumber;

    if (nextServiceNumber !== existing.serviceNumber) {
      const dup = await this.db
        .select({ id: officers.id })
        .from(officers)
        .where(
          and(
            eq(officers.agencyId, agencyId),
            eq(officers.serviceNumber, nextServiceNumber)
          )
        )
        .limit(1);
      if (dup.length > 0) {
        throw new RepositoryError(
          409,
          `Service number ${nextServiceNumber} already exists in this agency.`
        );
      }
    }

    const nowIso = new Date().toISOString();
    const nextFullName = input.fullName ? input.fullName.trim() : existing.fullName;
    const nextRank = input.rank ? input.rank.trim() : existing.rank;
    const nextTrack = input.assignmentTrack ?? (existing.assignmentTrack as "field" | "desk");
    const nextFirearm =
      input.firearmAuthorized !== undefined
        ? input.firearmAuthorized
          ? 1
          : 0
        : existing.firearmAuthorized;

    await this.db
      .update(officers)
      .set({
        fullName: nextFullName,
        serviceNumber: nextServiceNumber,
        rank: nextRank,
        assignmentTrack: nextTrack,
        firearmAuthorized: nextFirearm,
        updatedAt: nowIso,
      })
      .where(and(eq(officers.id, officerId), eq(officers.agencyId, agencyId)));

    return {
      id: existing.id,
      agencyId,
      fullName: nextFullName,
      serviceNumber: nextServiceNumber,
      rank: nextRank,
      assignmentTrack: nextTrack,
      firearmAuthorized: nextFirearm === 1,
      updatedAt: nowIso,
    };
  }

  async bulkInsertOfficers(
    ctx: TenantContext,
    validRows: Array<{
      fullName: string;
      serviceNumber: string;
      rank: string;
      assignmentTrack: "field" | "desk";
      firearmAuthorized: boolean;
    }>
  ): Promise<{ createdCount: number; skippedCount: number }> {
    const agencyId = assertAgencyId(ctx);
    const existingRows = await this.db
      .select({ serviceNumber: officers.serviceNumber })
      .from(officers)
      .where(eq(officers.agencyId, agencyId));

    const seen = new Set(existingRows.map((r) => r.serviceNumber.toUpperCase()));
    const nowIso = new Date().toISOString();
    const statements: D1PreparedStatement[] = [];
    let skippedCount = 0;

    for (const row of validRows) {
      const svc = row.serviceNumber.trim().toUpperCase();
      if (seen.has(svc)) {
        skippedCount++;
        continue;
      }
      seen.add(svc);
      statements.push(
        this.d1
          .prepare(
            `INSERT INTO officers (
              id, agency_id, full_name, service_number, rank,
              assignment_track, firearm_authorized, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .bind(
            crypto.randomUUID(),
            agencyId,
            row.fullName.trim(),
            svc,
            row.rank.trim(),
            row.assignmentTrack,
            row.firearmAuthorized ? 1 : 0,
            nowIso,
            nowIso
          )
      );
    }

    for (let i = 0; i < statements.length; i += 100) {
      await this.d1.batch(statements.slice(i, i + 100));
    }

    return {
      createdCount: statements.length,
      skippedCount,
    };
  }

  async listActiveCenters() {
    const activeCenters = await this.db
      .select()
      .from(centers)
      .where(eq(centers.isActive, 1))
      .orderBy(asc(centers.name));

    const [wsCounts, proctorCounts] = await Promise.all([
      this.db
        .select({
          centerId: workstations.centerId,
          count: sql<number>`count(*)`,
        })
        .from(workstations)
        .where(sql`${workstations.revokedAt} IS NULL`)
        .groupBy(workstations.centerId),
      this.db
        .select({
          centerId: users.centerId,
          count: sql<number>`count(*)`,
        })
        .from(users)
        .where(
          and(
            eq(users.role, "proctor"),
            eq(users.isActive, 1),
            eq(users.accountStatus, "active")
          )
        )
        .groupBy(users.centerId),
    ]);

    const wsMap = new Map(wsCounts.map((r) => [r.centerId, Number(r.count)]));
    const proctorMap = new Map(
      proctorCounts
        .filter((r): r is { centerId: string; count: number } => r.centerId !== null)
        .map((r) => [r.centerId, Number(r.count)])
    );

    return activeCenters
      .filter((c) => (wsMap.get(c.id) ?? 0) > 0 || (proctorMap.get(c.id) ?? 0) > 0)
      .map((c) => ({
        id: c.id,
        name: c.name,
        address: c.address,
        state: c.state,
        workstationCount: wsMap.get(c.id) ?? 0,
        proctorCount: proctorMap.get(c.id) ?? 0,
      }));
  }

  async getCenterSlots(centerId: string, dateKey: string) {
    const centerRows = await this.db
      .select()
      .from(centers)
      .where(and(eq(centers.id, centerId), eq(centers.isActive, 1)))
      .limit(1);
    const center = centerRows[0];
    if (!center) {
      throw new RepositoryError(404, "Active CBT centre not found");
    }

    const wsRows = await this.db
      .select({ count: sql<number>`count(*)` })
      .from(workstations)
      .where(
        and(
          eq(workstations.centerId, centerId),
          sql`${workstations.revokedAt} IS NULL`
        )
      );

    const capacityPerSlot = Math.max(1, Number(wsRows[0]?.count ?? 0));
    const { startIso, endIso } = watDayBoundsUtc(dateKey);

    const booked = await this.db
      .select({ scheduledFor: assessments.scheduledFor })
      .from(assessments)
      .where(
        and(
          eq(assessments.centerId, centerId),
          inArray(assessments.status, ["scheduled", "checked_in", "in_progress"]),
          sql`${assessments.scheduledFor} >= ${startIso} AND ${assessments.scheduledFor} < ${endIso}`
        )
      );

    const slotTimes = ["08:00", "10:00", "12:00", "14:00", "16:00"] as const;
    const slotCounts = new Map<string, number>();

    for (const row of booked) {
      if (watDateKey(row.scheduledFor) !== dateKey) continue;
      const d = new Date(row.scheduledFor);
      const watHour = (d.getUTCHours() + 1) % 24;
      let nearest: string = slotTimes[0];
      let bestDiff = 99;
      for (const s of slotTimes) {
        const sHour = Number(s.split(":")[0]);
        const diff = Math.abs(watHour - sHour);
        if (diff < bestDiff) {
          bestDiff = diff;
          nearest = s;
        }
      }
      slotCounts.set(nearest, (slotCounts.get(nearest) ?? 0) + 1);
    }

    const slots = slotTimes.map((timeWAT) => {
      const scheduledForUtc = watWallClockToUtc(dateKey, timeWAT).toISOString();
      const bookedCount = slotCounts.get(timeWAT) ?? 0;
      const availableCount = Math.max(0, capacityPerSlot - bookedCount);
      return {
        timeWAT,
        scheduledForUtc,
        bookedCount,
        capacity: capacityPerSlot,
        availableCount,
        available: availableCount > 0,
      };
    });

    return {
      centerId: center.id,
      centerName: center.name,
      date: dateKey,
      capacityPerSlot,
      slots,
    };
  }

  async listAssessments(
    ctx: TenantContext,
    query: {
      status?: string;
      search?: string;
      page: number;
      limit: number;
    }
  ) {
    const agencyId = assertAgencyId(ctx);

    const rows = await this.db
      .select({
        assessment: assessments,
        officer: officers,
        centerName: centers.name,
      })
      .from(assessments)
      .innerJoin(officers, eq(assessments.officerId, officers.id))
      .innerJoin(centers, eq(assessments.centerId, centers.id))
      .where(eq(officers.agencyId, agencyId))
      .orderBy(desc(assessments.scheduledFor));

    const ids = rows.map((r) => r.assessment.id);
    const detMap = new Map<string, typeof determinations.$inferSelect>();

    if (ids.length > 0) {
      const dets = await this.db
        .select()
        .from(determinations)
        .where(
          and(
            inArray(determinations.assessmentId, ids),
            eq(determinations.isFinal, 1)
          )
        )
        .orderBy(desc(determinations.signedAt));
      for (const det of dets) {
        if (!detMap.has(det.assessmentId)) {
          detMap.set(det.assessmentId, det);
        }
      }
    }

    const search = query.search?.trim().toLowerCase() ?? "";
    const filtered = rows.filter((r) => {
      if (query.status && query.status !== "all" && r.assessment.status !== query.status) {
        return false;
      }
      if (search.length > 0) {
        const hay =
          `${r.officer.fullName} ${r.officer.serviceNumber} ${r.officer.rank} ${r.centerName}`.toLowerCase();
        if (!hay.includes(search)) return false;
      }
      return true;
    });

    const total = filtered.length;
    const start = (query.page - 1) * query.limit;
    const pageItems = filtered.slice(start, start + query.limit).map((r) => {
      const det = detMap.get(r.assessment.id) ?? null;
      const isCleared =
        det && (det.result === "fit" || det.result === "fit_monitoring");
      return {
        id: r.assessment.id,
        officerId: r.officer.id,
        fullName: r.officer.fullName,
        serviceNumber: r.officer.serviceNumber,
        rank: r.officer.rank,
        assessmentType: r.assessment.assessmentType,
        centerId: r.assessment.centerId,
        centerName: r.centerName,
        status: r.assessment.status,
        scheduledFor: r.assessment.scheduledFor,
        scheduledForWAT: formatDateTimeWAT(r.assessment.scheduledFor),
        submittedAt: r.assessment.submittedAt,
        submittedAtWAT: r.assessment.submittedAt
          ? formatDateTimeWAT(r.assessment.submittedAt)
          : null,
        determinationResult: det?.result ?? null,
        certificateNumber: isCleared ? det.certificateNumber : null,
        certificateUrl:
          isCleared && det.certificateR2Key && !det.revokedAt
            ? `/api/files/${det.certificateR2Key}?download=1`
            : null,
        validUntil: isCleared ? det.validUntil : null,
        validUntilWAT:
          isCleared && det.validUntil ? formatDateWAT(det.validUntil) : null,
        revokedAt: det?.revokedAt ?? null,
      };
    });

    return {
      items: pageItems,
      total,
      page: query.page,
      limit: query.limit,
    };
  }

  async createAssessment(
    ctx: TenantContext,
    input: {
      officerId: string;
      centerId: string;
      scheduledFor: string;
      assessmentType: "initial" | "renewal" | "post_incident";
    }
  ) {
    const agencyId = assertAgencyId(ctx);

    const officerRows = await this.db
      .select()
      .from(officers)
      .where(eq(officers.id, input.officerId))
      .limit(1);
    const officer = officerRows[0];
    if (!officer) {
      throw new RepositoryError(404, "Officer not found");
    }
    if (officer.agencyId !== agencyId) {
      throw new RepositoryError(403, "Officer does not belong to your agency");
    }

    const centerRows = await this.db
      .select()
      .from(centers)
      .where(and(eq(centers.id, input.centerId), eq(centers.isActive, 1)))
      .limit(1);
    const center = centerRows[0];
    if (!center) {
      throw new RepositoryError(404, "Active CBT centre not found");
    }

    const openAssessments = await this.db
      .select({ id: assessments.id, status: assessments.status })
      .from(assessments)
      .where(
        and(
          eq(assessments.officerId, officer.id),
          inArray(assessments.status, [
            "scheduled",
            "checked_in",
            "in_progress",
            "submitted",
          ])
        )
      )
      .limit(1);

    if (openAssessments.length > 0) {
      throw new RepositoryError(
        409,
        "This officer already has an open assessment or pending clinical review."
      );
    }

    const scheduledMs = new Date(input.scheduledFor).getTime();
    const minAllowedMs = Date.now() - 12 * 60 * 60 * 1000;
    if (!Number.isFinite(scheduledMs) || scheduledMs < minAllowedMs) {
      throw new RepositoryError(
        400,
        "Scheduled appointment cannot be more than 12 hours in the past."
      );
    }

    const id = crypto.randomUUID();
    const nowIso = new Date().toISOString();
    const scheduledIso = new Date(scheduledMs).toISOString();

    await this.db.insert(assessments).values({
      id,
      officerId: officer.id,
      centerId: center.id,
      assessmentType: input.assessmentType,
      language: "en",
      scheduledFor: scheduledIso,
      status: "scheduled",
      createdAt: nowIso,
    });

    return {
      id,
      officerId: officer.id,
      centerId: center.id,
      centerName: center.name,
      assessmentType: input.assessmentType,
      status: "scheduled",
      scheduledFor: scheduledIso,
      scheduledForWAT: formatDateTimeWAT(scheduledIso),
      createdAt: nowIso,
    };
  }

  async canAccessCertificate(ctx: TenantContext, r2Key: string): Promise<boolean> {
    const agencyId = assertAgencyId(ctx);
    const rows = await this.db
      .select({ id: determinations.id })
      .from(determinations)
      .innerJoin(assessments, eq(determinations.assessmentId, assessments.id))
      .innerJoin(officers, eq(assessments.officerId, officers.id))
      .where(
        and(
          eq(determinations.certificateR2Key, r2Key),
          eq(officers.agencyId, agencyId)
        )
      )
      .limit(1);
    return rows.length > 0;
  }
}
