import { ClinicalPiiScrubber } from "@alethia/shared";
import { desc, eq, asc, sql } from "drizzle-orm";
import { createDb, type AppDb } from "../db/client";
import { auditLogs } from "../db/schema";
import { sha256Hex } from "../services/crypto";

export const AUDIT_GENESIS_HASH = "0".repeat(64);

export interface AuditRecordInput {
  actorUserId?: string | null;
  actorRole?: string | null;
  action: string;
  resourceType: string;
  resourceId?: string | null;
  ipHash: string;
  details?: Record<string, unknown>;
  createdAt?: string;
}

export function computeAuditEntryHash(input: {
  id: string;
  prevHash: string;
  createdAt: string;
  actorUserId: string | null;
  actorRole: string | null;
  action: string;
  resourceType: string;
  resourceId: string | null;
  ipHash: string;
  detailsJson: string;
}): string {
  return sha256Hex(
    JSON.stringify([
      input.id,
      input.prevHash,
      input.createdAt,
      input.actorUserId,
      input.actorRole,
      input.action,
      input.resourceType,
      input.resourceId,
      input.ipHash,
      input.detailsJson,
    ])
  );
}

export class AuditRepository {
  private readonly db: AppDb;
  private readonly d1: D1Database;

  constructor(d1: D1Database) {
    this.d1 = d1;
    this.db = createDb(d1);
  }

  async record(input: AuditRecordInput): Promise<void> {
    const id = crypto.randomUUID();
    const createdAt = input.createdAt ?? new Date().toISOString();
    const scrubbedDetails = input.details
      ? (ClinicalPiiScrubber.scrub(input.details) as Record<string, unknown>)
      : {};
    const detailsJson = JSON.stringify(scrubbedDetails);

    const latest = await this.db
      .select({ entryHash: auditLogs.entryHash })
      .from(auditLogs)
      .orderBy(desc(auditLogs.seq))
      .limit(1);

    const prevHash = latest[0]?.entryHash ?? AUDIT_GENESIS_HASH;
    const entryHash = computeAuditEntryHash({
      id,
      prevHash,
      createdAt,
      actorUserId: input.actorUserId ?? null,
      actorRole: input.actorRole ?? null,
      action: input.action,
      resourceType: input.resourceType,
      resourceId: input.resourceId ?? null,
      ipHash: input.ipHash,
      detailsJson,
    });

    await this.d1
      .prepare(
        `INSERT INTO audit_logs (
          id, actor_user_id, actor_role, action, resource_type, resource_id,
          ip_hash, details_json, prev_hash, entry_hash, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        id,
        input.actorUserId ?? null,
        input.actorRole ?? null,
        input.action,
        input.resourceType,
        input.resourceId ?? null,
        input.ipHash,
        detailsJson,
        prevHash,
        entryHash,
        createdAt
      )
      .run();
  }

  async listPaginated(params: {
    action?: string;
    page: number;
    limit: number;
  }) {
    const offset = (params.page - 1) * params.limit;
    const whereClause = params.action
      ? eq(auditLogs.action, params.action)
      : undefined;

    const [items, totalRows] = await Promise.all([
      this.db
        .select()
        .from(auditLogs)
        .where(whereClause)
        .orderBy(desc(auditLogs.seq))
        .limit(params.limit)
        .offset(offset),
      this.db
        .select({ count: sql<number>`count(*)` })
        .from(auditLogs)
        .where(whereClause),
    ]);

    return {
      items,
      total: Number(totalRows[0]?.count ?? 0),
      page: params.page,
      limit: params.limit,
    };
  }

  async verifyChain(): Promise<{
    valid: boolean;
    checkedCount: number;
    brokenAtSeq: number | null;
    latestHash: string | null;
  }> {
    const rows = await this.db
      .select()
      .from(auditLogs)
      .orderBy(asc(auditLogs.seq));

    let expectedPrev = AUDIT_GENESIS_HASH;
    let latestHash: string | null = null;

    for (const row of rows) {
      if (row.prevHash !== expectedPrev) {
        return {
          valid: false,
          checkedCount: rows.length,
          brokenAtSeq: row.seq,
          latestHash,
        };
      }
      const recomputed = computeAuditEntryHash({
        id: row.id,
        prevHash: row.prevHash,
        createdAt: row.createdAt,
        actorUserId: row.actorUserId ?? null,
        actorRole: row.actorRole ?? null,
        action: row.action,
        resourceType: row.resourceType,
        resourceId: row.resourceId ?? null,
        ipHash: row.ipHash,
        detailsJson: row.detailsJson,
      });

      if (recomputed !== row.entryHash) {
        return {
          valid: false,
          checkedCount: rows.length,
          brokenAtSeq: row.seq,
          latestHash,
        };
      }

      expectedPrev = row.entryHash;
      latestHash = row.entryHash;
    }

    return {
      valid: true,
      checkedCount: rows.length,
      brokenAtSeq: null,
      latestHash,
    };
  }
}
