import { formatDateTimeWAT } from "@alethia/shared";
import { and, asc, eq, isNull, or, sql } from "drizzle-orm";
import { createDb, type AppDb } from "../db/client";
import {
  agencies,
  centers,
  determinations,
  officers,
  users,
  workstations,
} from "../db/schema";
import type { TenantContext } from "../env";
import { RepositoryError } from "./agency.repository";

function assertAdminContext(ctx: TenantContext): string {
  if (ctx.role !== "admin" || ctx.accountStatus !== "active") {
    throw new RepositoryError(403, "System Admin privileges required");
  }
  return ctx.userId;
}

function makeAgencyCode(agencyName: string): string {
  const words = agencyName
    .toUpperCase()
    .replace(/[^A-Z0-9\s]/g, "")
    .split(/\s+/)
    .filter(Boolean);
  const prefix = words
    .slice(0, 3)
    .map((w) => w.slice(0, 3))
    .join("-")
    .slice(0, 12) || "AGY";
  const suffix = crypto.randomUUID().slice(0, 4).toUpperCase();
  return `${prefix}-${suffix}`;
}

export class AdminRepository {
  private readonly db: AppDb;
  private readonly d1: D1Database;

  constructor(d1: D1Database) {
    this.d1 = d1;
    this.db = createDb(d1);
  }

  async getDirectory(
    ctx: TenantContext,
    query: {
      search?: string;
      type: "all" | "agency" | "center" | "proctor" | "clinician";
    }
  ) {
    assertAdminContext(ctx);
    const search = query.search?.trim().toLowerCase() ?? "";

    const [agencyRows, centerRows, userRows, wsCounts, officerCounts] =
      await Promise.all([
        this.db.select().from(agencies).orderBy(asc(agencies.name)),
        this.db.select().from(centers).orderBy(asc(centers.name)),
        this.db
          .select({
            id: users.id,
            email: users.email,
            name: users.name,
            role: users.role,
            clinicianType: users.clinicianType,
            agencyId: users.agencyId,
            centerId: users.centerId,
            licenseNumber: users.licenseNumber,
            licensingBody: users.licensingBody,
            licenceVerifiedAt: users.licenceVerifiedAt,
            accountStatus: users.accountStatus,
            mfaEnabled: users.mfaEnabled,
            isActive: users.isActive,
            createdAt: users.createdAt,
          })
          .from(users)
          .orderBy(asc(users.name)),
        this.db
          .select({
            centerId: workstations.centerId,
            count: sql<number>`count(*)`,
          })
          .from(workstations)
          .where(isNull(workstations.revokedAt))
          .groupBy(workstations.centerId),
        this.db
          .select({
            agencyId: officers.agencyId,
            count: sql<number>`count(*)`,
          })
          .from(officers)
          .groupBy(officers.agencyId),
      ]);

    const wsCountMap = new Map(wsCounts.map((w) => [w.centerId, Number(w.count)]));
    const officerCountMap = new Map(
      officerCounts.map((o) => [o.agencyId, Number(o.count)])
    );
    const agencyNameMap = new Map(agencyRows.map((a) => [a.id, a.name]));
    const centerNameMap = new Map(centerRows.map((c) => [c.id, c.name]));

    const filteredAgencies =
      query.type === "all" || query.type === "agency"
        ? agencyRows
            .filter((a) =>
              search
                ? `${a.name} ${a.code} ${a.state} ${a.serviceType}`
                    .toLowerCase()
                    .includes(search)
                : true
            )
            .map((a) => ({
              ...a,
              isActive: a.isActive === 1,
              officerCount: officerCountMap.get(a.id) ?? 0,
            }))
        : [];

    const filteredCenters =
      query.type === "all" || query.type === "center"
        ? centerRows
            .filter((c) =>
              search
                ? `${c.name} ${c.address} ${c.state}`.toLowerCase().includes(search)
                : true
            )
            .map((c) => ({
              id: c.id,
              name: c.name,
              address: c.address,
              state: c.state,
              isActive: c.isActive === 1,
              workstationCount: wsCountMap.get(c.id) ?? 0,
              createdAt: c.createdAt,
            }))
        : [];

    const filteredUsers = userRows
      .filter((u) => {
        if (query.type === "proctor" && u.role !== "proctor") return false;
        if (query.type === "clinician" && u.role !== "clinician") return false;
        if (query.type === "agency" && u.role !== "agency") return false;
        if (query.type === "center") return false;
        if (search) {
          const hay = `${u.name} ${u.email} ${u.licenseNumber ?? ""} ${u.role}`.toLowerCase();
          if (!hay.includes(search)) return false;
        }
        return true;
      })
      .map((u) => ({
        ...u,
        mfaEnabled: u.mfaEnabled === 1,
        isActive: u.isActive === 1,
        agencyName: u.agencyId ? agencyNameMap.get(u.agencyId) ?? null : null,
        centerName: u.centerId ? centerNameMap.get(u.centerId) ?? null : null,
      }));

    return {
      agencies: filteredAgencies,
      centers: filteredCenters,
      users: filteredUsers,
    };
  }

  async ensureEmailAvailable(email: string): Promise<string> {
    const normalized = email.trim().toLowerCase();
    const existing = await this.db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.email, normalized))
      .limit(1);
    if (existing.length > 0) {
      throw new RepositoryError(409, "A user with this email already exists.");
    }
    return normalized;
  }

  async createAgencyInvite(params: {
    ctx: TenantContext;
    agencyName: string;
    serviceType: string;
    state: string;
    adminName: string;
    email: string;
    tokenHash: string;
    expiresAtIso: string;
  }) {
    const adminId = assertAdminContext(params.ctx);
    const normalizedEmail = await this.ensureEmailAvailable(params.email);

    const agencyId = crypto.randomUUID();
    const userId = crypto.randomUUID();
    const code = makeAgencyCode(params.agencyName);
    const nowIso = new Date().toISOString();

    await this.d1.batch([
      this.d1
        .prepare(
          `INSERT INTO agencies (id, name, code, service_type, state, is_active, created_at)
           VALUES (?, ?, ?, ?, ?, 1, ?)`
        )
        .bind(
          agencyId,
          params.agencyName.trim(),
          code,
          params.serviceType.trim(),
          params.state.trim(),
          nowIso
        ),
      this.d1
        .prepare(
          `INSERT INTO users (
            id, email, password_hash, role, clinician_type, name, agency_id, center_id,
            license_number, licensing_body, licence_verified_at, licence_verified_by,
            account_status, mfa_secret_enc, mfa_enabled, is_active, created_at, updated_at
          ) VALUES (?, ?, NULL, 'agency', NULL, ?, ?, NULL, NULL, NULL, NULL, NULL, 'invited', NULL, 0, 1, ?, ?)`
        )
        .bind(userId, normalizedEmail, params.adminName.trim(), agencyId, nowIso, nowIso),
      this.d1
        .prepare(
          `INSERT INTO invite_tokens (token_hash, user_id, invited_by_user_id, expires_at, used_at, created_at)
           VALUES (?, ?, ?, ?, NULL, ?)`
        )
        .bind(params.tokenHash, userId, adminId, params.expiresAtIso, nowIso),
    ]);

    return { userId, agencyId, email: normalizedEmail, code };
  }

  async createProctorInvite(params: {
    ctx: TenantContext;
    name: string;
    email: string;
    centerId?: string;
    newCenter?: {
      name: string;
      address: string;
      state: string;
      staffExitCodeHash: string;
    };
    tokenHash: string;
    expiresAtIso: string;
  }) {
    const adminId = assertAdminContext(params.ctx);
    const normalizedEmail = await this.ensureEmailAvailable(params.email);
    const nowIso = new Date().toISOString();
    const userId = crypto.randomUUID();

    if (!params.centerId && !params.newCenter) {
      throw new RepositoryError(
        400,
        "Either an existing centerId or newCenter details must be provided."
      );
    }

    const stmts: D1PreparedStatement[] = [];
    let resolvedCenterId = params.centerId ?? "";

    if (params.newCenter) {
      resolvedCenterId = crypto.randomUUID();
      stmts.push(
        this.d1
          .prepare(
            `INSERT INTO centers (id, name, address, state, staff_exit_code_hash, is_active, created_at)
             VALUES (?, ?, ?, ?, ?, 1, ?)`
          )
          .bind(
            resolvedCenterId,
            params.newCenter.name.trim(),
            params.newCenter.address.trim(),
            params.newCenter.state.trim(),
            params.newCenter.staffExitCodeHash,
            nowIso
          )
      );
    } else {
      const existingCenter = await this.db
        .select({ id: centers.id })
        .from(centers)
        .where(eq(centers.id, resolvedCenterId))
        .limit(1);
      if (existingCenter.length === 0) {
        throw new RepositoryError(404, "Target CBT centre not found");
      }
    }

    stmts.push(
      this.d1
        .prepare(
          `INSERT INTO users (
            id, email, password_hash, role, clinician_type, name, agency_id, center_id,
            license_number, licensing_body, licence_verified_at, licence_verified_by,
            account_status, mfa_secret_enc, mfa_enabled, is_active, created_at, updated_at
          ) VALUES (?, ?, NULL, 'proctor', NULL, ?, NULL, ?, NULL, NULL, NULL, NULL, 'invited', NULL, 0, 1, ?, ?)`
        )
        .bind(userId, normalizedEmail, params.name.trim(), resolvedCenterId, nowIso, nowIso),
      this.d1
        .prepare(
          `INSERT INTO invite_tokens (token_hash, user_id, invited_by_user_id, expires_at, used_at, created_at)
           VALUES (?, ?, ?, ?, NULL, ?)`
        )
        .bind(params.tokenHash, userId, adminId, params.expiresAtIso, nowIso)
    );

    await this.d1.batch(stmts);
    return { userId, centerId: resolvedCenterId, email: normalizedEmail };
  }

  async createClinicianInvite(params: {
    ctx: TenantContext;
    name: string;
    email: string;
    clinicianType: "psychiatrist" | "psychologist";
    licenseNumber: string;
    licensingBody: "MDCN" | "NACCP";
    licenceChecked: boolean;
    tokenHash: string;
    expiresAtIso: string;
  }) {
    const adminId = assertAdminContext(params.ctx);
    const normalizedEmail = await this.ensureEmailAvailable(params.email);
    const nowIso = new Date().toISOString();
    const userId = crypto.randomUUID();

    await this.d1.batch([
      this.d1
        .prepare(
          `INSERT INTO users (
            id, email, password_hash, role, clinician_type, name, agency_id, center_id,
            license_number, licensing_body, licence_verified_at, licence_verified_by,
            account_status, mfa_secret_enc, mfa_enabled, is_active, created_at, updated_at
          ) VALUES (?, ?, NULL, 'clinician', ?, ?, NULL, NULL, ?, ?, ?, ?, 'invited', NULL, 0, 1, ?, ?)`
        )
        .bind(
          userId,
          normalizedEmail,
          params.clinicianType,
          params.name.trim(),
          params.licenseNumber.trim(),
          params.licensingBody,
          params.licenceChecked ? nowIso : null,
          params.licenceChecked ? adminId : null,
          nowIso,
          nowIso
        ),
      this.d1
        .prepare(
          `INSERT INTO invite_tokens (token_hash, user_id, invited_by_user_id, expires_at, used_at, created_at)
           VALUES (?, ?, ?, ?, NULL, ?)`
        )
        .bind(params.tokenHash, userId, adminId, params.expiresAtIso, nowIso),
    ]);

    return { userId, email: normalizedEmail };
  }

  async updateUser(
    ctx: TenantContext,
    userId: string,
    input: {
      isActive?: boolean;
      verifyLicence?: boolean;
      licenseNumber?: string;
    }
  ) {
    const adminId = assertAdminContext(ctx);
    const rows = await this.db
      .select()
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);

    const existing = rows[0];
    if (!existing) {
      throw new RepositoryError(404, "User not found");
    }

    const nowIso = new Date().toISOString();
    const nextIsActive =
      input.isActive !== undefined ? (input.isActive ? 1 : 0) : existing.isActive;
    let nextStatus = existing.accountStatus;
    let nextVerifiedAt = existing.licenceVerifiedAt;
    let nextVerifiedBy = existing.licenceVerifiedBy;
    const nextLicense = input.licenseNumber
      ? input.licenseNumber.trim()
      : existing.licenseNumber;

    if (input.verifyLicence) {
      nextVerifiedAt = nowIso;
      nextVerifiedBy = adminId;
      if (existing.accountStatus === "pending_licence") {
        nextStatus = "active";
      }
    }

    if (input.isActive === false) {
      nextStatus = "suspended";
    } else if (input.isActive === true && existing.accountStatus === "suspended") {
      if (!existing.passwordHash) {
        nextStatus = "invited";
      } else if (
        existing.role === "clinician" &&
        !nextVerifiedAt
      ) {
        nextStatus = "pending_licence";
      } else {
        nextStatus = "active";
      }
    }

    const stmts: D1PreparedStatement[] = [
      this.d1
        .prepare(
          `UPDATE users
           SET is_active = ?, account_status = ?, licence_verified_at = ?,
               licence_verified_by = ?, license_number = ?, updated_at = ?
           WHERE id = ?`
        )
        .bind(
          nextIsActive,
          nextStatus,
          nextVerifiedAt,
          nextVerifiedBy,
          nextLicense,
          nowIso,
          userId
        ),
    ];

    if (nextIsActive === 0) {
      stmts.push(
        this.d1.prepare(`DELETE FROM sessions WHERE user_id = ?`).bind(userId)
      );
    }

    await this.d1.batch(stmts);

    return {
      id: userId,
      isActive: nextIsActive === 1,
      accountStatus: nextStatus,
      licenceVerifiedAt: nextVerifiedAt,
      licenseNumber: nextLicense,
    };
  }

  async updateCenter(
    ctx: TenantContext,
    centerId: string,
    input: {
      isActive?: boolean;
      staffExitCodeHash?: string;
    }
  ) {
    assertAdminContext(ctx);
    const rows = await this.db
      .select()
      .from(centers)
      .where(eq(centers.id, centerId))
      .limit(1);
    const existing = rows[0];
    if (!existing) {
      throw new RepositoryError(404, "CBT centre not found");
    }

    const nextActive =
      input.isActive !== undefined ? (input.isActive ? 1 : 0) : existing.isActive;
    const nextExitHash =
      input.staffExitCodeHash ?? existing.staffExitCodeHash;

    await this.db
      .update(centers)
      .set({
        isActive: nextActive,
        staffExitCodeHash: nextExitHash,
      })
      .where(eq(centers.id, centerId));

    return {
      id: centerId,
      name: existing.name,
      isActive: nextActive === 1,
      exitCodeRotated: Boolean(input.staffExitCodeHash),
    };
  }

  async revokeCertificate(
    ctx: TenantContext,
    idOrCertNumber: string,
    reason: string
  ) {
    const adminId = assertAdminContext(ctx);
    const rows = await this.db
      .select()
      .from(determinations)
      .where(
        or(
          eq(determinations.id, idOrCertNumber),
          eq(determinations.certificateNumber, idOrCertNumber.toUpperCase())
        )
      )
      .limit(1);

    const existing = rows[0];
    if (!existing || !existing.certificateNumber) {
      throw new RepositoryError(404, "Certificate not found");
    }
    if (existing.revokedAt) {
      throw new RepositoryError(409, "Certificate is already revoked");
    }

    const nowIso = new Date().toISOString();
    await this.db
      .update(determinations)
      .set({
        revokedAt: nowIso,
        revokedBy: adminId,
        revokedReason: reason.trim(),
      })
      .where(and(eq(determinations.id, existing.id), isNull(determinations.revokedAt)));

    return {
      determinationId: existing.id,
      certificateNumber: existing.certificateNumber,
      revokedAt: nowIso,
      revokedAtWAT: formatDateTimeWAT(nowIso),
    };
  }
}
