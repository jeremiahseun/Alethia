import { getCookie } from "hono/cookie";
import { createMiddleware } from "hono/factory";
import type { AppEnv, UserRole } from "../env";
import {
  SESSION_COOKIE_NAME,
  SESSION_IDLE_TIMEOUT_MS,
  STATION_COOKIE_NAME,
  clearSessionCookie,
  clearStationCookie,
} from "../lib/http";
import { AuthRepository, toTenantContext } from "../repositories/auth.repository";
import { StationRepository } from "../repositories/station.repository";
import { sha256Hex } from "../services/crypto";

const PUBLIC_EXACT_ROUTES = new Set([
  "GET /api/health",
  "POST /api/auth/login",
  "POST /api/auth/logout",
  "POST /api/auth/invite/accept",
  "POST /api/auth/reset/request",
  "POST /api/auth/reset/confirm",
  "POST /api/telemetry/ingest",
]);

const MFA_PENDING_VERIFICATION_ROUTES = new Set([
  "GET /api/auth/me",
  "POST /api/auth/logout",
  "POST /api/auth/mfa/verify",
  "POST /api/auth/mfa/recovery",
]);

const MFA_ENROLLMENT_ROUTES = new Set([
  "POST /api/auth/mfa/setup",
  "POST /api/auth/mfa/confirm",
]);

function isPublicOrStationBypass(method: string, path: string): boolean {
  if (PUBLIC_EXACT_ROUTES.has(`${method} ${path}`)) return true;
  if (method === "GET" && /^\/api\/verify\/[^/]+$/.test(path)) return true;
  if (path.startsWith("/api/station/")) return true;
  return false;
}

export const globalAuthMiddleware = createMiddleware<AppEnv>(async (c, next) => {
  const method = c.req.method;
  const path = c.req.path;

  if (!path.startsWith("/api/")) {
    await next();
    return;
  }

  if (isPublicOrStationBypass(method, path)) {
    await next();
    return;
  }

  const rawToken = getCookie(c, SESSION_COOKIE_NAME);
  const requestId = c.get("requestId");

  if (!rawToken) {
    return c.json({ error: "Authentication required", requestId }, 401);
  }

  const tokenHash = sha256Hex(rawToken);
  const authRepo = new AuthRepository(c.env.DB);
  const session = await authRepo.findSessionWithUser(tokenHash);

  if (!session) {
    clearSessionCookie(c);
    return c.json({ error: "Invalid or expired session", requestId }, 401);
  }

  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const expiresMs = new Date(session.expiresAt).getTime();
  const lastActiveMs = new Date(session.lastActiveAt).getTime();

  const isAbsoluteExpired = !Number.isFinite(expiresMs) || expiresMs <= nowMs;
  const isIdleExpired =
    !Number.isFinite(lastActiveMs) ||
    nowMs - lastActiveMs > SESSION_IDLE_TIMEOUT_MS;

  if (isAbsoluteExpired || isIdleExpired) {
    await authRepo.deleteSession(tokenHash);
    clearSessionCookie(c);
    return c.json(
      {
        error:
          isIdleExpired && !isAbsoluteExpired
            ? "Session expired due to inactivity"
            : "Session expired due to timeout",
        code:
          isIdleExpired && !isAbsoluteExpired
            ? "SESSION_IDLE_EXPIRED"
            : "SESSION_EXPIRED",
        requestId,
      },
      401
    );
  }

  const { user } = session;
  if (
    !user.isActive ||
    user.accountStatus === "suspended" ||
    user.accountStatus === "invited"
  ) {
    await authRepo.deleteSession(tokenHash);
    clearSessionCookie(c);
    return c.json({ error: "Account is not active", requestId }, 403);
  }

  await authRepo.touchSession(tokenHash, nowIso);

  const routeKey = `${method} ${path}`;
  const allowedWithoutMfa =
    MFA_PENDING_VERIFICATION_ROUTES.has(routeKey) ||
    (!user.mfaEnabled && MFA_ENROLLMENT_ROUTES.has(routeKey));

  if (!allowedWithoutMfa) {
    const requiresMfa = user.role === "clinician" || user.role === "admin";
    if (requiresMfa && !user.mfaEnabled) {
      return c.json(
        {
          error: "Multi-factor authentication setup is required",
          code: "MFA_SETUP_REQUIRED",
          requestId,
        },
        403
      );
    }
    if (user.mfaEnabled && !session.mfaVerified) {
      return c.json(
        {
          error: "Multi-factor authentication verification is required",
          code: "MFA_REQUIRED",
          requestId,
        },
        403
      );
    }
  }

  c.set("tenantContext", toTenantContext(user, tokenHash, session.mfaVerified));
  await next();
});

export function requireRole(...roles: UserRole[]) {
  return createMiddleware<AppEnv>(async (c, next) => {
    const ctx = c.get("tenantContext");
    const requestId = c.get("requestId");
    if (!ctx) {
      return c.json({ error: "Authentication required", requestId }, 401);
    }
    if (!roles.includes(ctx.role)) {
      return c.json({ error: "Forbidden", requestId }, 403);
    }
    await next();
  });
}

export const stationAuthMiddleware = createMiddleware<AppEnv>(async (c, next) => {
  const requestId = c.get("requestId");
  const rawToken = getCookie(c, STATION_COOKIE_NAME);
  if (!rawToken) {
    return c.json({ error: "Workstation is not registered", requestId }, 401);
  }

  const tokenHash = sha256Hex(rawToken);
  const stationRepo = new StationRepository(c.env.DB);
  const found = await stationRepo.findWorkstationByTokenHash(tokenHash);

  if (!found) {
    clearStationCookie(c);
    return c.json(
      { error: "Workstation registration is invalid or revoked", requestId },
      401
    );
  }

  const nowMs = Date.now();
  const lastUsedMs = found.lastUsedAt ? new Date(found.lastUsedAt).getTime() : 0;
  if (nowMs - lastUsedMs > 5 * 60_000) {
    await stationRepo.touchWorkstation(
      found.workstationId,
      new Date(nowMs).toISOString()
    );
  }

  c.set("stationContext", {
    workstationId: found.workstationId,
    centerId: found.centerId,
    centerName: found.centerName,
    label: found.label,
  });

  await next();
});
