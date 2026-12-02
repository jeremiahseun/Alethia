import { createMiddleware } from "hono/factory";
import type { AppEnv } from "../env";
import { getAllowedOrigins } from "../lib/http";

const MUTATING_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

export const csrfOriginMiddleware = createMiddleware<AppEnv>(async (c, next) => {
  if (!MUTATING_METHODS.has(c.req.method)) {
    await next();
    return;
  }

  const allowedOrigins = getAllowedOrigins(c.env);
  const origin = c.req.header("origin")?.trim();
  const secFetchSite = c.req.header("sec-fetch-site")?.trim().toLowerCase();

  if (origin) {
    if (!allowedOrigins.includes(origin)) {
      return c.json(
        { error: "CSRF origin check failed", requestId: c.get("requestId") },
        403
      );
    }
  } else if (secFetchSite !== "same-origin") {
    return c.json(
      { error: "Missing or invalid request origin", requestId: c.get("requestId") },
      403
    );
  }

  const contentType = c.req.header("content-type")?.trim().toLowerCase();
  if (contentType) {
    const isJson =
      contentType === "application/json" ||
      contentType.startsWith("application/json;");
    const isMultipart =
      contentType === "multipart/form-data" ||
      contentType.startsWith("multipart/form-data;");
    if (!isJson && !isMultipart) {
      return c.json(
        {
          error: "Unsupported Content-Type for mutating request",
          requestId: c.get("requestId"),
        },
        415
      );
    }
  }

  await next();
});
