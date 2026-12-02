import { Hono } from "hono";
import type { AppEnv, Bindings } from "./env";
import { adminRoutes } from "./features/admin/admin.routes";
import { agencyRoutes } from "./features/agency/agency.routes";
import { authRoutes } from "./features/auth/auth.routes";
import { clinicalRoutes } from "./features/clinical/clinical.routes";
import { filesRoutes } from "./features/files/files.routes";
import { healthRoutes } from "./features/health/health.routes";
import { proctorRoutes } from "./features/proctor/proctor.routes";
import { stationRoutes } from "./features/station/station.routes";
import { telemetryRoutes } from "./features/telemetry/telemetry.routes";
import { verifyRoutes } from "./features/verify/verify.routes";
import { SESSION_IDLE_TIMEOUT_MS, safeExecutionCtx } from "./lib/http";
import { globalAuthMiddleware } from "./middleware/auth";
import { corsMiddleware } from "./middleware/cors";
import { csrfOriginMiddleware } from "./middleware/csrf";
import { observabilityMiddleware } from "./middleware/observability";
import { requestIdMiddleware } from "./middleware/requestId";
import { securityHeadersMiddleware } from "./middleware/securityHeaders";
import { createObservability } from "./services/observability";
import { R2StorageService } from "./services/storage";

export { RateLimiterDO } from "./durable-objects/RateLimiterDO";

export const app = new Hono<AppEnv>();

// Ordered global middleware pipeline
app.use("*", requestIdMiddleware);
app.use("*", securityHeadersMiddleware);
app.use("*", corsMiddleware);
app.use("*", csrfOriginMiddleware);
app.use("*", observabilityMiddleware);
app.use("*", globalAuthMiddleware);

// Feature route mounts
app.route("/api/health", healthRoutes);
app.route("/api/auth", authRoutes);
app.route("/api/agency", agencyRoutes);
app.route("/api/proctor", proctorRoutes);
app.route("/api/station", stationRoutes);
app.route("/api/clinical", clinicalRoutes);
app.route("/api/files", filesRoutes);
app.route("/api/verify", verifyRoutes);
app.route("/api/telemetry", telemetryRoutes);
app.route("/api/admin", adminRoutes);

app.notFound((c) => {
  return c.json(
    {
      error: "Not found",
      requestId: c.get("requestId"),
    },
    404
  );
});

app.onError(async (err, c) => {
  const obs =
    c.get("obs") ?? createObservability(c.env, safeExecutionCtx(c));
  const tenant = c.get("tenantContext");
  await obs.captureException(err, {
    source: "api",
    requestId: c.get("requestId"),
    route: c.req.path,
    userId: tenant?.userId,
    role: tenant?.role,
  });
  return c.json(
    {
      error: "Something went wrong. Please try again.",
      requestId: c.get("requestId"),
    },
    500
  );
});

async function runDailyMaintenance(env: Bindings): Promise<void> {
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const idleCutoffIso = new Date(nowMs - SESSION_IDLE_TIMEOUT_MS).toISOString();
  const tokenArchiveCutoffIso = new Date(
    nowMs - 7 * 24 * 60 * 60 * 1000
  ).toISOString();
  const obsCutoffIso = new Date(nowMs - 30 * 24 * 60 * 60 * 1000).toISOString();

  await env.DB.batch([
    env.DB.prepare(
      `DELETE FROM sessions WHERE expires_at < ? OR last_active_at < ?`
    ).bind(nowIso, idleCutoffIso),
    env.DB.prepare(
      `DELETE FROM password_reset_tokens WHERE expires_at < ? OR (used_at IS NOT NULL AND used_at < ?)`
    ).bind(nowIso, tokenArchiveCutoffIso),
    env.DB.prepare(
      `DELETE FROM invite_tokens WHERE expires_at < ? OR (used_at IS NOT NULL AND used_at < ?)`
    ).bind(nowIso, tokenArchiveCutoffIso),
    env.DB.prepare(`DELETE FROM system_errors WHERE created_at < ?`).bind(
      obsCutoffIso
    ),
    env.DB.prepare(`DELETE FROM system_events WHERE created_at < ?`).bind(
      obsCutoffIso
    ),
  ]);

  // Export previous UTC day's audit_logs slice as immutable JSONL to R2
  const todayMidnightUtc = new Date(
    Date.UTC(
      new Date(nowMs).getUTCFullYear(),
      new Date(nowMs).getUTCMonth(),
      new Date(nowMs).getUTCDate(),
      0,
      0,
      0,
      0
    )
  );
  const yesterdayMidnightUtc = new Date(
    todayMidnightUtc.getTime() - 24 * 60 * 60 * 1000
  );

  const rows = await env.DB.prepare(
    `SELECT seq, id, actor_user_id, actor_role, action, resource_type, resource_id,
            ip_hash, details_json, prev_hash, entry_hash, created_at
     FROM audit_logs
     WHERE created_at >= ? AND created_at < ?
     ORDER BY seq ASC`
  )
    .bind(yesterdayMidnightUtc.toISOString(), todayMidnightUtc.toISOString())
    .all();

  if (rows.results.length > 0) {
    const yyyy = yesterdayMidnightUtc.getUTCFullYear();
    const mm = String(yesterdayMidnightUtc.getUTCMonth() + 1).padStart(2, "0");
    const dd = String(yesterdayMidnightUtc.getUTCDate()).padStart(2, "0");
    const archiveKey = `audit-archives/${yyyy}/${mm}/${dd}.jsonl`;
    const jsonl = rows.results.map((r) => JSON.stringify(r)).join("\n") + "\n";

    const storage = new R2StorageService(env.STORAGE);
    await storage.putExactKey(archiveKey, jsonl, "application/x-ndjson");
  }
}

export default {
  fetch: app.fetch,
  async scheduled(
    _controller: ScheduledController,
    env: Bindings,
    ctx: ExecutionContext
  ): Promise<void> {
    ctx.waitUntil(runDailyMaintenance(env));
  },
};
