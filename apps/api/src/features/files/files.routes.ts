import { Hono } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import type { AppEnv } from "../../env";
import { getClientIp, handleRouteError } from "../../lib/http";
import { requireRole } from "../../middleware/auth";
import { AgencyRepository } from "../../repositories/agency.repository";
import { AuditRepository } from "../../repositories/audit.repository";
import { ClinicalRepository } from "../../repositories/clinical.repository";
import { ClinicalPolicyService } from "../../services/clinicalPolicy";
import { hashClientIp } from "../../services/crypto";
import {
  R2StorageService,
  isAllowedMediaFolder,
  isSafeObjectKeySegment,
} from "../../services/storage";

export const filesRoutes = new Hono<AppEnv>();

filesRoutes.use("*", requireRole("clinician", "agency"));

const DEFAULT_MIME_BY_FOLDER: Record<
  "photos" | "voice" | "videos" | "certificates",
  string
> = {
  photos: "image/jpeg",
  voice: "audio/webm",
  videos: "video/webm",
  certificates: "application/pdf",
};

filesRoutes.get("/:folder/:key", async (c) => {
  const ctx = c.get("tenantContext")!;
  const requestId = c.get("requestId");

  if (ctx.accountStatus !== "active") {
    return c.json({ error: "Account is not active for file access", requestId }, 403);
  }

  const folder = c.req.param("folder");
  const keySegment = c.req.param("key");

  if (!isAllowedMediaFolder(folder) || !isSafeObjectKeySegment(keySegment)) {
    return c.json({ error: "Invalid file path", requestId }, 400);
  }

  const r2Key = `${folder}/${keySegment}`;
  const policy = new ClinicalPolicyService(c.env);

  try {
    let authorized = false;

    if (ctx.role === "agency") {
      if (folder !== "certificates") {
        return c.json(
          {
            error: "Agencies are restricted to fitness certificates under NDPA 2023",
            requestId,
          },
          403
        );
      }
      const agencyRepo = new AgencyRepository(c.env.DB);
      authorized = await agencyRepo.canAccessCertificate(ctx, r2Key);
    } else if (ctx.role === "clinician") {
      const clinicalRepo = new ClinicalRepository(c.env.DB);
      authorized = await clinicalRepo.canAccessMediaKey(ctx, policy, folder, r2Key);
    }

    if (!authorized) {
      return c.json({ error: "Access denied or file not found", requestId }, 403);
    }

    const auditRepo = new AuditRepository(c.env.DB);
    await auditRepo.record({
      actorUserId: ctx.userId,
      actorRole: ctx.role,
      action: "file.read",
      resourceType: folder,
      resourceId: r2Key,
      ipHash: hashClientIp(getClientIp(c), c.env.IP_HASH_PEPPER),
    });

    const isDownload = c.req.query("download") === "1";
    const downloadFilename = isDownload
      ? folder === "certificates"
        ? `Alethia-Certificate-${keySegment}`
        : keySegment
      : undefined;

    const storage = new R2StorageService(c.env.STORAGE);
    const streamed = await storage.streamObject(r2Key, c.req.header("range"), {
      downloadFilename,
      contentTypeFallback: DEFAULT_MIME_BY_FOLDER[folder],
    });
    return c.newResponse(
      streamed.body,
      streamed.status as ContentfulStatusCode,
      Object.fromEntries(streamed.headers.entries())
    );
  } catch (err) {
    return handleRouteError(c, err);
  }
});
