import { telemetryIngestSchema } from "@alethia/shared";
import { Hono } from "hono";
import type { AppEnv } from "../../env";
import { getClientIp } from "../../lib/http";
import { validateJson } from "../../lib/validation";
import { RateLimiterService } from "../../services/rateLimiter";

export const telemetryRoutes = new Hono<AppEnv>();

telemetryRoutes.post(
  "/ingest",
  validateJson(telemetryIngestSchema),
  async (c) => {
    const requestId = c.get("requestId");
    const clientIp = getClientIp(c);
    const limiter = new RateLimiterService(c.env);
    const ipLimit = await limiter.consume("TELEMETRY_IP", clientIp);

    if (!ipLimit.allowed) {
      c.header("Retry-After", String(ipLimit.retryAfterSec));
      return c.json({ error: "Telemetry rate limit exceeded", requestId }, 429);
    }

    const { items } = c.req.valid("json");
    const obs = c.get("obs");
    const tenant = c.get("tenantContext");

    if (obs) {
      await Promise.all(
        items.map((item) => {
          if (item.kind === "error") {
            return obs.captureMessage(item.level, item.message, {
              source: "web",
              requestId,
              route: item.route,
              userId: tenant?.userId,
              role: tenant?.role,
              extra: item.stack ? { stack: item.stack } : undefined,
            });
          }
          return obs.track(
            item.eventName,
            {
              ...(item.durationMs !== undefined
                ? { durationMs: item.durationMs }
                : {}),
              ...(item.statusCode !== undefined
                ? { statusCode: item.statusCode }
                : {}),
              ...(item.tags ?? {}),
            },
            {
              source: "web",
              requestId,
              userId: tenant?.userId,
              role: tenant?.role,
            }
          );
        })
      );
    }

    return c.json({ ok: true, accepted: items.length }, 202);
  }
);
