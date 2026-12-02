import type { AuthUser } from "@alethia/shared";
import { and, eq, gt, isNull } from "drizzle-orm";
import { createDb, type AppDb } from "../db/client";
import {
  agencies,
  centers,
  inviteTokens,
  passwordResetTokens,
  sessions,
  users,
} from "../db/schema";
import type {
  AccountStatus,
  ClinicianType,
  TenantContext,
  UserRole,
} from "../env";

export interface UserWithPlace {
  id: string;
  email: string;
  passwordHash: string | null;
  role: UserRole;
  clinicianType: ClinicianType | null;
  name: string;
  agencyId: string | null;
  centerId: string | null;
  licenseNumber: string | null;
  licensingBody: string | null;
  licenceVerifiedAt: string | null;
  accountStatus: AccountStatus;
  mfaSecretEnc: string | null;
  mfaEnabled: boolean;
  isActive: boolean;
  place: string | null;
}

export interface SessionRecord {
  tokenHash: string;
  userId: string;
  mfaVerified: boolean;
  lastActiveAt: string;
  expiresAt: string;
  user: UserWithPlace;
}

export function toAuthUser(
  user: Pick<
    UserWithPlace,
    | "id"
    | "email"
    | "name"
    | "role"
    | "clinicianType"
    | "licenseNumber"
    | "licensingBody"
    | "place"
    | "agencyId"
    | "centerId"
    | "mfaEnabled"
    | "accountStatus"
  >,
  mfaVerified: boolean
): AuthUser {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
    clinicianType: user.clinicianType,
    licenseNumber: user.licenseNumber,
    licensingBody: user.licensingBody,
    place: user.place,
    agencyId: user.agencyId,
    centerId: user.centerId,
    mfaEnabled: user.mfaEnabled,
    mfaVerified,
    accountStatus: user.accountStatus,
  };
}

export function toTenantContext(
  user: UserWithPlace,
  sessionTokenHash: string,
  mfaVerified: boolean
): TenantContext {
  return {
    userId: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
    clinicianType: user.clinicianType,
    licenseNumber: user.licenseNumber,
    licensingBody: user.licensingBody,
    place: user.place,
    agencyId: user.agencyId,
    centerId: user.centerId,
    mfaEnabled: user.mfaEnabled,
    mfaVerified,
    accountStatus: user.accountStatus,
    sessionTokenHash,
  };
}

export class AuthRepository {
  private readonly db: AppDb;
  private readonly d1: D1Database;

  constructor(d1: D1Database) {
    this.d1 = d1;
    this.db = createDb(d1);
  }

  private mapUserRow(row: {
    user: typeof users.$inferSelect;
    agencyName: string | null;
    centerName: string | null;
  }): UserWithPlace {
    const u = row.user;
    let place: string | null = null;
    if (u.role === "agency") {
      place = row.agencyName;
    } else if (u.role === "proctor") {
      place = row.centerName;
    } else if (u.role === "clinician") {
      place = u.licensingBody ?? "Clinical Governance";
    } else if (u.role === "admin") {
      place = "System Governance";
    }

    return {
      id: u.id,
      email: u.email,
      passwordHash: u.passwordHash,
      role: u.role as UserRole,
      clinicianType: (u.clinicianType as ClinicianType | null) ?? null,
      name: u.name,
      agencyId: u.agencyId,
      centerId: u.centerId,
      licenseNumber: u.licenseNumber,
      licensingBody: u.licensingBody,
      licenceVerifiedAt: u.licenceVerifiedAt,
      accountStatus: u.accountStatus as AccountStatus,
      mfaSecretEnc: u.mfaSecretEnc,
      mfaEnabled: u.mfaEnabled === 1,
      isActive: u.isActive === 1,
      place,
    };
  }

  async findUserByEmail(email: string): Promise<UserWithPlace | null> {
    const normalized = email.trim().toLowerCase();
    const rows = await this.db
      .select({
        user: users,
        agencyName: agencies.name,
        centerName: centers.name,
      })
      .from(users)
      .leftJoin(agencies, eq(users.agencyId, agencies.id))
      .leftJoin(centers, eq(users.centerId, centers.id))
      .where(eq(users.email, normalized))
      .limit(1);

    const first = rows[0];
    return first ? this.mapUserRow(first) : null;
  }

  async findUserById(userId: string): Promise<UserWithPlace | null> {
    const rows = await this.db
      .select({
        user: users,
        agencyName: agencies.name,
        centerName: centers.name,
      })
      .from(users)
      .leftJoin(agencies, eq(users.agencyId, agencies.id))
      .leftJoin(centers, eq(users.centerId, centers.id))
      .where(eq(users.id, userId))
      .limit(1);

    const first = rows[0];
    return first ? this.mapUserRow(first) : null;
  }

  async createSession(params: {
    tokenHash: string;
    userId: string;
    mfaVerified: boolean;
    ipHash: string;
    userAgent: string;
    nowIso: string;
    expiresAtIso: string;
  }): Promise<void> {
    await this.db.insert(sessions).values({
      tokenHash: params.tokenHash,
      userId: params.userId,
      mfaVerified: params.mfaVerified ? 1 : 0,
      ipHash: params.ipHash,
      userAgent: params.userAgent.slice(0, 256),
      lastActiveAt: params.nowIso,
      expiresAt: params.expiresAtIso,
      createdAt: params.nowIso,
    });
  }

  async findSessionWithUser(tokenHash: string): Promise<SessionRecord | null> {
    const rows = await this.db
      .select({
        session: sessions,
        user: users,
        agencyName: agencies.name,
        centerName: centers.name,
      })
      .from(sessions)
      .innerJoin(users, eq(sessions.userId, users.id))
      .leftJoin(agencies, eq(users.agencyId, agencies.id))
      .leftJoin(centers, eq(users.centerId, centers.id))
      .where(eq(sessions.tokenHash, tokenHash))
      .limit(1);

    const first = rows[0];
    if (!first) return null;

    return {
      tokenHash: first.session.tokenHash,
      userId: first.session.userId,
      mfaVerified: first.session.mfaVerified === 1,
      lastActiveAt: first.session.lastActiveAt,
      expiresAt: first.session.expiresAt,
      user: this.mapUserRow({
        user: first.user,
        agencyName: first.agencyName,
        centerName: first.centerName,
      }),
    };
  }

  async touchSession(tokenHash: string, nowIso: string): Promise<void> {
    await this.db
      .update(sessions)
      .set({ lastActiveAt: nowIso })
      .where(eq(sessions.tokenHash, tokenHash));
  }

  async markSessionMfaVerified(tokenHash: string, nowIso: string): Promise<void> {
    await this.db
      .update(sessions)
      .set({ mfaVerified: 1, lastActiveAt: nowIso })
      .where(eq(sessions.tokenHash, tokenHash));
  }

  async deleteSession(tokenHash: string): Promise<void> {
    await this.db.delete(sessions).where(eq(sessions.tokenHash, tokenHash));
  }

  async deleteAllUserSessions(userId: string): Promise<void> {
    await this.db.delete(sessions).where(eq(sessions.userId, userId));
  }

  async enableMfaWithRecoveryCodes(params: {
    userId: string;
    sessionTokenHash: string;
    mfaSecretEnc: string;
    recoveryCodeHashes: string[];
    nowIso: string;
  }): Promise<void> {
    const stmts: D1PreparedStatement[] = [
      this.d1
        .prepare(
          `UPDATE users
           SET mfa_secret_enc = ?, mfa_enabled = 1, updated_at = ?
           WHERE id = ?`
        )
        .bind(params.mfaSecretEnc, params.nowIso, params.userId),
      this.d1
        .prepare(`DELETE FROM mfa_recovery_codes WHERE user_id = ?`)
        .bind(params.userId),
      ...params.recoveryCodeHashes.map((codeHash) =>
        this.d1
          .prepare(
            `INSERT INTO mfa_recovery_codes (id, user_id, code_hash, used_at, created_at)
             VALUES (?, ?, ?, NULL, ?)`
          )
          .bind(crypto.randomUUID(), params.userId, codeHash, params.nowIso)
      ),
      this.d1
        .prepare(
          `UPDATE sessions
           SET mfa_verified = 1, last_active_at = ?
           WHERE token_hash = ?`
        )
        .bind(params.nowIso, params.sessionTokenHash),
    ];

    await this.d1.batch(stmts);
  }

  async consumeMfaRecoveryCode(params: {
    userId: string;
    codeHash: string;
    sessionTokenHash: string;
    nowIso: string;
  }): Promise<boolean> {
    // Atomically mark a single matching unused code as used first to prevent concurrent reuse
    const updated = await this.d1
      .prepare(
        `UPDATE mfa_recovery_codes
         SET used_at = ?
         WHERE id = (
           SELECT id FROM mfa_recovery_codes
           WHERE user_id = ? AND code_hash = ? AND used_at IS NULL
           LIMIT 1
         ) AND used_at IS NULL
         RETURNING id`
      )
      .bind(params.nowIso, params.userId, params.codeHash)
      .first<{ id: string }>();

    if (!updated) return false;

    await this.d1
      .prepare(
        `UPDATE sessions SET mfa_verified = 1, last_active_at = ? WHERE token_hash = ?`
      )
      .bind(params.nowIso, params.sessionTokenHash)
      .run();

    return true;
  }

  async findValidInviteByTokenHash(tokenHash: string, nowIso: string) {
    const rows = await this.db
      .select({
        invite: inviteTokens,
        user: users,
      })
      .from(inviteTokens)
      .innerJoin(users, eq(inviteTokens.userId, users.id))
      .where(
        and(
          eq(inviteTokens.tokenHash, tokenHash),
          isNull(inviteTokens.usedAt),
          gt(inviteTokens.expiresAt, nowIso)
        )
      )
      .limit(1);

    return rows[0] ?? null;
  }

  async acceptInvite(params: {
    tokenHash: string;
    userId: string;
    passwordHash: string;
    nextStatus: AccountStatus;
    nowIso: string;
  }): Promise<void> {
    await this.d1.batch([
      this.d1
        .prepare(
          `UPDATE users
           SET password_hash = ?, account_status = ?, is_active = 1, updated_at = ?
           WHERE id = ?`
        )
        .bind(params.passwordHash, params.nextStatus, params.nowIso, params.userId),
      this.d1
        .prepare(
          `UPDATE invite_tokens SET used_at = ? WHERE token_hash = ? AND used_at IS NULL`
        )
        .bind(params.nowIso, params.tokenHash),
    ]);
  }

  async createPasswordResetToken(params: {
    tokenHash: string;
    userId: string;
    expiresAtIso: string;
    nowIso: string;
  }): Promise<void> {
    await this.db.insert(passwordResetTokens).values({
      tokenHash: params.tokenHash,
      userId: params.userId,
      expiresAt: params.expiresAtIso,
      usedAt: null,
      createdAt: params.nowIso,
    });
  }

  async findValidResetToken(tokenHash: string, nowIso: string) {
    const rows = await this.db
      .select({
        reset: passwordResetTokens,
        user: users,
      })
      .from(passwordResetTokens)
      .innerJoin(users, eq(passwordResetTokens.userId, users.id))
      .where(
        and(
          eq(passwordResetTokens.tokenHash, tokenHash),
          isNull(passwordResetTokens.usedAt),
          gt(passwordResetTokens.expiresAt, nowIso)
        )
      )
      .limit(1);

    return rows[0] ?? null;
  }

  async confirmPasswordReset(params: {
    tokenHash: string;
    userId: string;
    passwordHash: string;
    nowIso: string;
  }): Promise<void> {
    await this.d1.batch([
      this.d1
        .prepare(
          `UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?`
        )
        .bind(params.passwordHash, params.nowIso, params.userId),
      this.d1
        .prepare(
          `UPDATE password_reset_tokens SET used_at = ? WHERE token_hash = ? AND used_at IS NULL`
        )
        .bind(params.nowIso, params.tokenHash),
      this.d1.prepare(`DELETE FROM sessions WHERE user_id = ?`).bind(params.userId),
    ]);
  }
}
