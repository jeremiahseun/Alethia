import { createMiddleware } from "hono/factory";
import type { AppEnv } from "../env";
import { safeExecutionCtx } from "../lib/http";
import { createObservability } from "../services/observability";

export const observabilityMiddleware = createMiddleware<AppEnv>(async (c, next) => {
  const startMs = Date.now();
  const obs = createObservability(c.env, safeExecutionCtx(c));
  c.set("obs", obs);

  try {
    await next();
  } catch (err) {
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
  }

  const durationMs = Date.now() - startMs;
  const status = c.res.status;
  if (status >= 500 || durationMs >= 1500) {
    await obs.recordMetric("http.request_slow_or_error", durationMs, "ms", {
      route: c.req.path,
      status: String(status),
    });
  }
});
