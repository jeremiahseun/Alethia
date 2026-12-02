import { certIdParamSchema } from "@alethia/shared";
import { Hono } from "hono";
import type { AppEnv } from "../../env";
import { getClientIp } from "../../lib/http";
import { AuditRepository } from "../../repositories/audit.repository";
import { VerifyRepository } from "../../repositories/verify.repository";
import { hashClientIp } from "../../services/crypto";
import { RateLimiterService } from "../../services/rateLimiter";

export const verifyRoutes = new Hono<AppEnv>();

verifyRoutes.get("/:certId", async (c) => {
  const requestId = c.get("requestId");
  const clientIp = getClientIp(c);
  const limiter = new RateLimiterService(c.env);
  const ipLimit = await limiter.consume("VERIFY_IP", clientIp);

  if (!ipLimit.allowed) {
    c.header("Retry-After", String(ipLimit.retryAfterSec));
    return c.json(
      {
        error: "Verification rate limit exceeded. Please try again shortly.",
        requestId,
      },
      429
    );
  }

  const parsed = certIdParamSchema.safeParse(c.req.param("certId"));
  if (!parsed.success) {
    return c.json(
      {
        error: parsed.error.issues[0]?.message ?? "Invalid certificate number format",
        requestId,
      },
      400
    );
  }

  const repo = new VerifyRepository(c.env.DB);
  const result = await repo.lookupCertificate(parsed.data);

  const auditRepo = new AuditRepository(c.env.DB);
  await auditRepo.record({
    actorUserId: null,
    actorRole: "public",
    action: "verify.lookup",
    resourceType: "certificate",
    resourceId: parsed.data,
    ipHash: hashClientIp(clientIp, c.env.IP_HASH_PEPPER),
    details: { status: result.status },
  });

  return c.json(result);
});
