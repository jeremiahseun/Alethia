import { createMiddleware } from "hono/factory";
import type { AppEnv } from "../env";
import { getAllowedOrigins } from "../lib/http";

function applyCorsHeaders(
  setHeader: (name: string, value: string) => void,
  origin: string
): void {
  setHeader("Access-Control-Allow-Origin", origin);
  setHeader("Vary", "Origin");
  setHeader("Access-Control-Allow-Credentials", "true");
  setHeader(
    "Access-Control-Allow-Methods",
    "GET, POST, PUT, PATCH, DELETE, OPTIONS"
  );
  setHeader(
    "Access-Control-Allow-Headers",
    "Content-Type, X-Station-Unlock, Range"
  );
  setHeader(
    "Access-Control-Expose-Headers",
    "Content-Range, Accept-Ranges, Content-Disposition, X-Request-Id"
  );
  setHeader("Access-Control-Max-Age", "600");
}

export const corsMiddleware = createMiddleware<AppEnv>(async (c, next) => {
  const allowedOrigins = getAllowedOrigins(c.env);
  const origin = c.req.header("origin")?.trim();

  if (origin) {
    if (!allowedOrigins.includes(origin)) {
      if (c.req.method === "OPTIONS") {
        return c.json(
          { error: "Origin not allowed", requestId: c.get("requestId") },
          403
        );
      }
      return c.json(
        { error: "CORS origin rejected", requestId: c.get("requestId") },
        403
      );
    }

    applyCorsHeaders((k, v) => c.header(k, v), origin);
  }

  if (c.req.method === "OPTIONS") {
    return c.body(null, 204);
  }

  await next();

  if (origin) {
    applyCorsHeaders((k, v) => c.header(k, v), origin);
  }
});
