import {
  checkInRequestSchema,
  proctorDashboardQuerySchema,
  regeneratePinRequestSchema,
  registerStationRequestSchema,
  resolveAlertRequestSchema,
  revokeStationRequestSchema,
} from "@alethia/shared";
import { Hono } from "hono";
import type { AppEnv } from "../../env";
import {
  clearSessionCookie,
  getClientIp,
  handleRouteError,
  setStationCookie,
} from "../../lib/http";
import { validateJson, validateQuery } from "../../lib/validation";
import { requireRole } from "../../middleware/auth";
import { AuditRepository } from "../../repositories/audit.repository";
import {
  ProctorRepository,
  type WorkstationHeartbeat,
} from "../../repositories/proctor.repository";
import {
  generatePin6,
  hashClientIp,
  randomTokenHex,
  sha256Hex,
} from "../../services/crypto";

export const proctorRoutes = new Hono<AppEnv>();

proctorRoutes.use("*", requireRole("proctor"));

const PIN_TTL_MS = 30 * 60 * 1000; // 30 minutes

proctorRoutes.get(
  "/dashboard",
  validateQuery(proctorDashboardQuerySchema),
  async (c) => {
    const ctx = c.get("tenantContext")!;
    const query = c.req.valid("query");
    const repo = new ProctorRepository(c.env.DB);

    try {
      const stations = await repo.listCenterWorkstations(ctx);
      const heartbeatEntries = await Promise.all(
        stations.map(async (ws): Promise<[string, WorkstationHeartbeat | null]> => {
          const val = await c.env.HEARTBEATS.get<WorkstationHeartbeat>(
            `ws:${ws.id}`,
            "json"
          );
          return [ws.id, val];
        })
      );
      const heartbeatMap = new Map(heartbeatEntries);
      const dashboard = await repo.getDashboard(ctx, query, heartbeatMap);
      return c.json(dashboard);
    } catch (err) {
      return handleRouteError(c, err);
    }
  }
);

proctorRoutes.post(
  "/check-in",
  validateJson(checkInRequestSchema),
  async (c) => {
    const ctx = c.get("tenantContext")!;
    const { assessmentId } = c.req.valid("json");
    const pin = generatePin6();
    const pinHash = sha256Hex(pin);
    const pinExpiresAt = new Date(Date.now() + PIN_TTL_MS).toISOString();

    const repo = new ProctorRepository(c.env.DB);
    const auditRepo = new AuditRepository(c.env.DB);

    try {
      const result = await repo.checkInAssessment(
        ctx,
        assessmentId,
        pinHash,
        pinExpiresAt
      );
      await auditRepo.record({
        actorUserId: ctx.userId,
        actorRole: ctx.role,
        action: "proctor.checkin",
        resourceType: "assessment",
        resourceId: assessmentId,
        ipHash: hashClientIp(getClientIp(c), c.env.IP_HASH_PEPPER),
        details: { centerId: ctx.centerId },
      });
      return c.json({
        ...result,
        pin, // Shown ONCE to proctor
      });
    } catch (err) {
      return handleRouteError(c, err);
    }
  }
);

proctorRoutes.post(
  "/regenerate-pin",
  validateJson(regeneratePinRequestSchema),
  async (c) => {
    const ctx = c.get("tenantContext")!;
    const { assessmentId } = c.req.valid("json");
    const pin = generatePin6();
    const pinHash = sha256Hex(pin);
    const pinExpiresAt = new Date(Date.now() + PIN_TTL_MS).toISOString();

    const repo = new ProctorRepository(c.env.DB);
    const auditRepo = new AuditRepository(c.env.DB);

    try {
      const result = await repo.regeneratePin(
        ctx,
        assessmentId,
        pinHash,
        pinExpiresAt
      );
      await auditRepo.record({
        actorUserId: ctx.userId,
        actorRole: ctx.role,
        action: "proctor.pin_regen",
        resourceType: "assessment",
        resourceId: assessmentId,
        ipHash: hashClientIp(getClientIp(c), c.env.IP_HASH_PEPPER),
        details: { centerId: ctx.centerId },
      });
      return c.json({
        ...result,
        pin,
      });
    } catch (err) {
      return handleRouteError(c, err);
    }
  }
);

proctorRoutes.post(
  "/register-station",
  validateJson(registerStationRequestSchema),
  async (c) => {
    const ctx = c.get("tenantContext")!;
    const { label } = c.req.valid("json");
    const rawStationToken = randomTokenHex(32);
    const tokenHash = sha256Hex(rawStationToken);

    const repo = new ProctorRepository(c.env.DB);
    const auditRepo = new AuditRepository(c.env.DB);

    try {
      const workstation = await repo.registerStationAndRevokeProctorSession(
        ctx,
        label,
        tokenHash
      );

      setStationCookie(c, rawStationToken);
      clearSessionCookie(c);

      await auditRepo.record({
        actorUserId: ctx.userId,
        actorRole: ctx.role,
        action: "station.register",
        resourceType: "workstation",
        resourceId: workstation.workstationId,
        ipHash: hashClientIp(getClientIp(c), c.env.IP_HASH_PEPPER),
        details: {
          centerId: workstation.centerId,
          label: workstation.label,
          proctorSessionRevoked: true,
        },
      });

      return c.json({
        workstation,
        sessionRevoked: true,
      });
    } catch (err) {
      return handleRouteError(c, err);
    }
  }
);

proctorRoutes.post(
  "/revoke-station",
  validateJson(revokeStationRequestSchema),
  async (c) => {
    const ctx = c.get("tenantContext")!;
    const { workstationId } = c.req.valid("json");

    const repo = new ProctorRepository(c.env.DB);
    const auditRepo = new AuditRepository(c.env.DB);

    try {
      const result = await repo.revokeStation(ctx, workstationId);
      await c.env.HEARTBEATS.delete(`ws:${workstationId}`);
      await auditRepo.record({
        actorUserId: ctx.userId,
        actorRole: ctx.role,
        action: "station.revoke",
        resourceType: "workstation",
        resourceId: workstationId,
        ipHash: hashClientIp(getClientIp(c), c.env.IP_HASH_PEPPER),
        details: { label: result.label, centerId: ctx.centerId },
      });
      return c.json({ ok: true, ...result });
    } catch (err) {
      return handleRouteError(c, err);
    }
  }
);

proctorRoutes.post(
  "/resolve-alert",
  validateJson(resolveAlertRequestSchema),
  async (c) => {
    const ctx = c.get("tenantContext")!;
    const { assessmentId, notes } = c.req.valid("json");

    const repo = new ProctorRepository(c.env.DB);
    const auditRepo = new AuditRepository(c.env.DB);

    try {
      const result = await repo.resolveAlert(ctx, assessmentId, notes);
      await auditRepo.record({
        actorUserId: ctx.userId,
        actorRole: ctx.role,
        action: "proctor.alert_resolved",
        resourceType: "assessment",
        resourceId: assessmentId,
        ipHash: hashClientIp(getClientIp(c), c.env.IP_HASH_PEPPER),
        details: { centerId: ctx.centerId },
      });
      return c.json({ ok: true, ...result });
    } catch (err) {
      return handleRouteError(c, err);
    }
  }
);
