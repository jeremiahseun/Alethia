import { createMiddleware } from "hono/factory";
import type { AppEnv } from "../env";

export const requestIdMiddleware = createMiddleware<AppEnv>(async (c, next) => {
  const requestId = crypto.randomUUID();
  c.set("requestId", requestId);
  c.set("tenantContext", null);
  c.set("stationContext", null);
  c.set("obs", null);
  c.header("X-Request-Id", requestId);
  await next();
  c.header("X-Request-Id", requestId);
});
