import type { Context } from "hono";
import { deleteCookie, setCookie } from "hono/cookie";
import type { AppEnv, Bindings } from "../env";
import { RepositoryError } from "../repositories/agency.repository";
import { ClinicalPolicyError } from "../services/clinicalPolicy";
import { MagicByteValidationError } from "../services/magicBytes";

export const SESSION_COOKIE_NAME = "alethia_session";
export const STATION_COOKIE_NAME = "alethia_station";

export const SESSION_TTL_SECONDS = 12 * 60 * 60; // 12 hours
export const SESSION_IDLE_TIMEOUT_MS = 30 * 60 * 1000; // 30 minutes
export const STATION_COOKIE_TTL_SECONDS = 30 * 24 * 60 * 60; // 30 days

export function getAllowedOrigins(env: Pick<Bindings, "ALLOWED_ORIGINS">): string[] {
  return env.ALLOWED_ORIGINS.split(",")
    .map((s) => s.trim())
    .filter((s) => s.length > 0 && s !== "*");
}

export function getClientIp(c: Context<AppEnv>): string {
  return c.req.header("cf-connecting-ip")?.trim() || "127.0.0.1";
}

export function isSecureCookie(c: Context<AppEnv>): boolean {
  if (c.env.ENVIRONMENT === "production") return true;
  if (c.req.header("x-forwarded-proto") === "https") return true;
  try {
    return new URL(c.req.url).protocol === "https:";
  } catch {
    return false;
  }
}

export function setSessionCookie(c: Context<AppEnv>, rawToken: string): void {
  setCookie(c, SESSION_COOKIE_NAME, rawToken, {
    httpOnly: true,
    secure: isSecureCookie(c),
    sameSite: "Lax",
    path: "/",
    maxAge: SESSION_TTL_SECONDS,
  });
}

export function clearSessionCookie(c: Context<AppEnv>): void {
  deleteCookie(c, SESSION_COOKIE_NAME, {
    httpOnly: true,
    secure: isSecureCookie(c),
    sameSite: "Lax",
    path: "/",
  });
}

export function setStationCookie(c: Context<AppEnv>, rawToken: string): void {
  setCookie(c, STATION_COOKIE_NAME, rawToken, {
    httpOnly: true,
    secure: isSecureCookie(c),
    sameSite: "Strict",
    path: "/",
    maxAge: STATION_COOKIE_TTL_SECONDS,
  });
}

export function clearStationCookie(c: Context<AppEnv>): void {
  deleteCookie(c, STATION_COOKIE_NAME, {
    httpOnly: true,
    secure: isSecureCookie(c),
    sameSite: "Strict",
    path: "/",
  });
}

import type { WaitUntilContext } from "../services/observability";

export function safeExecutionCtx(
  c: Context<AppEnv>
): WaitUntilContext | undefined {
  try {
    return c.executionCtx;
  } catch {
    return undefined;
  }
}

export function handleRouteError(c: Context<AppEnv>, err: unknown): Response {
  const requestId = c.get("requestId");
  if (
    err instanceof RepositoryError ||
    err instanceof ClinicalPolicyError ||
    err instanceof MagicByteValidationError
  ) {
    return c.json({ error: err.message, requestId }, err.status);
  }
  throw err;
}

export function zodValidationHook<T>(
  result:
    | { success: true; data: T }
    | {
        success: false;
        error: { issues: ReadonlyArray<{ message: string; path: ReadonlyArray<PropertyKey> }> };
      },
  c: Context<AppEnv>
): Response | undefined {
  if (result.success) return undefined;
  const first = result.error.issues[0];
  const message = first?.message ?? "Invalid request payload";
  return c.json(
    {
      error: message,
      code: "VALIDATION_ERROR",
      requestId: c.get("requestId"),
    },
    400
  );
}
