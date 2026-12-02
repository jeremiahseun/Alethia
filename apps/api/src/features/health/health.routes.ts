import { formatDateTimeWAT } from "@alethia/shared";
import { Hono } from "hono";
import type { AppEnv } from "../../env";

export const healthRoutes = new Hono<AppEnv>();

healthRoutes.get("/", async (c) => {
  const hasBindings = Boolean(
    c.env.DB && c.env.STORAGE && c.env.HEARTBEATS && c.env.RATE_LIMITER
  );

  try {
    await c.env.DB.prepare("SELECT 1 AS ok").first();
    return c.json({
      ok: hasBindings,
      status: hasBindings ? "healthy" : "degraded",
      timestampWAT: formatDateTimeWAT(new Date()),
      environment: c.env.ENVIRONMENT,
    });
  } catch {
    return c.json(
      {
        ok: false,
        status: "unhealthy",
        timestampWAT: formatDateTimeWAT(new Date()),
        environment: c.env.ENVIRONMENT,
      },
      503
    );
  }
});
