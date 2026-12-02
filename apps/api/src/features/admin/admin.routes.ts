import {
  adminAuditQuerySchema,
  adminDirectoryQuerySchema,
  adminInviteRequestSchema,
  adminRevokeCertificateSchema,
  adminUpdateCenterSchema,
  adminUpdateUserSchema,
  formatDateTimeWAT,
  uuidSchema,
} from "@alethia/shared";
import { Hono } from "hono";
import type { AppEnv } from "../../env";
import { getClientIp, handleRouteError } from "../../lib/http";
import { validateJson, validateQuery } from "../../lib/validation";
import { requireRole } from "../../middleware/auth";
import { AdminRepository } from "../../repositories/admin.repository";
import { AuditRepository } from "../../repositories/audit.repository";
import {
  hashClientIp,
  randomTokenHex,
  scryptHash,
  sha256Hex,
} from "../../services/crypto";
import { createEmailService } from "../../services/email";

export const adminRoutes = new Hono<AppEnv>();

adminRoutes.use("*", requireRole("admin"));

const INVITE_TTL_MS = 72 * 60 * 60 * 1000;

adminRoutes.get(
  "/directory",
  validateQuery(adminDirectoryQuerySchema),
  async (c) => {
    const ctx = c.get("tenantContext")!;
    const query = c.req.valid("query");
    const repo = new AdminRepository(c.env.DB);
    try {
      const directory = await repo.getDirectory(ctx, query);
      return c.json(directory);
    } catch (err) {
      return handleRouteError(c, err);
    }
  }
);

adminRoutes.post(
  "/invites",
  validateJson(adminInviteRequestSchema),
  async (c) => {
    const ctx = c.get("tenantContext")!;
    const input = c.req.valid("json");
    const repo = new AdminRepository(c.env.DB);
    const auditRepo = new AuditRepository(c.env.DB);
    const emailService = createEmailService(c.env);

    const rawToken = randomTokenHex(32);
    const tokenHash = sha256Hex(rawToken);
    const expiresAtIso = new Date(Date.now() + INVITE_TTL_MS).toISOString();
    const inviteUrl = `${c.env.PUBLIC_APP_URL.replace(/\/+$/, "")}/invite?token=${rawToken}`;

    try {
      let createdUserId = "";
      let recipientName = "";
      let roleLabel = "";
      let targetEmail = "";

      if (input.kind === "agency") {
        const res = await repo.createAgencyInvite({
          ctx,
          agencyName: input.agencyName,
          serviceType: input.serviceType,
          state: input.state,
          adminName: input.adminName,
          email: input.email,
          tokenHash,
          expiresAtIso,
        });
        createdUserId = res.userId;
        targetEmail = res.email;
        recipientName = input.adminName;
        roleLabel = `Agency Administrator (${input.agencyName})`;
      } else if (input.kind === "proctor") {
        const exitCodeHash = input.newCenter
          ? await scryptHash(input.newCenter.staffExitCode)
          : undefined;
        const res = await repo.createProctorInvite({
          ctx,
          name: input.name,
          email: input.email,
          centerId: input.centerId,
          newCenter: input.newCenter
            ? {
                name: input.newCenter.name,
                address: input.newCenter.address,
                state: input.newCenter.state,
                staffExitCodeHash: exitCodeHash!,
              }
            : undefined,
          tokenHash,
          expiresAtIso,
        });
        createdUserId = res.userId;
        targetEmail = res.email;
        recipientName = input.name;
        roleLabel = "CBT Centre Invigilator / Proctor";
      } else {
        const res = await repo.createClinicianInvite({
          ctx,
          name: input.name,
          email: input.email,
          clinicianType: input.clinicianType,
          licenseNumber: input.licenseNumber,
          licensingBody: input.licensingBody,
          licenceChecked: input.licenceChecked,
          tokenHash,
          expiresAtIso,
        });
        createdUserId = res.userId;
        targetEmail = res.email;
        recipientName = input.name;
        roleLabel =
          input.clinicianType === "psychiatrist"
            ? "Consultant Psychiatrist"
            : "Clinical Psychologist";
      }

      await emailService.sendInviteEmail({
        toEmail: targetEmail,
        recipientName,
        roleLabel,
        inviteUrl,
        expiresAtWAT: formatDateTimeWAT(expiresAtIso),
      });

      await auditRepo.record({
        actorUserId: ctx.userId,
        actorRole: ctx.role,
        action: "admin.invite_created",
        resourceType: "user",
        resourceId: createdUserId,
        ipHash: hashClientIp(getClientIp(c), c.env.IP_HASH_PEPPER),
        details: { kind: input.kind },
      });

      return c.json(
        {
          invited: true,
          userId: createdUserId,
          email: targetEmail,
          ...(c.env.ENVIRONMENT === "development" ? { devInviteUrl: inviteUrl } : {}),
        },
        201
      );
    } catch (err) {
      return handleRouteError(c, err);
    }
  }
);

adminRoutes.patch(
  "/users/:id",
  validateJson(adminUpdateUserSchema),
  async (c) => {
    const ctx = c.get("tenantContext")!;
    const parsedId = uuidSchema.safeParse(c.req.param("id"));
    if (!parsedId.success) {
      return c.json(
        { error: "Invalid user ID", requestId: c.get("requestId") },
        400
      );
    }

    const input = c.req.valid("json");
    const repo = new AdminRepository(c.env.DB);
    const auditRepo = new AuditRepository(c.env.DB);

    try {
      const user = await repo.updateUser(ctx, parsedId.data, input);
      await auditRepo.record({
        actorUserId: ctx.userId,
        actorRole: ctx.role,
        action: "admin.user_updated",
        resourceType: "user",
        resourceId: parsedId.data,
        ipHash: hashClientIp(getClientIp(c), c.env.IP_HASH_PEPPER),
        details: {
          isActive: user.isActive,
          accountStatus: user.accountStatus,
          verifiedLicence: Boolean(input.verifyLicence),
        },
      });
      return c.json({ ok: true, user });
    } catch (err) {
      return handleRouteError(c, err);
    }
  }
);

adminRoutes.patch(
  "/centers/:id",
  validateJson(adminUpdateCenterSchema),
  async (c) => {
    const ctx = c.get("tenantContext")!;
    const parsedId = uuidSchema.safeParse(c.req.param("id"));
    if (!parsedId.success) {
      return c.json(
        { error: "Invalid centre ID", requestId: c.get("requestId") },
        400
      );
    }

    const input = c.req.valid("json");
    const repo = new AdminRepository(c.env.DB);
    const auditRepo = new AuditRepository(c.env.DB);

    try {
      const staffExitCodeHash = input.staffExitCode
        ? await scryptHash(input.staffExitCode)
        : undefined;
      const center = await repo.updateCenter(ctx, parsedId.data, {
        isActive: input.isActive,
        staffExitCodeHash,
      });
      await auditRepo.record({
        actorUserId: ctx.userId,
        actorRole: ctx.role,
        action: "admin.center_updated",
        resourceType: "center",
        resourceId: parsedId.data,
        ipHash: hashClientIp(getClientIp(c), c.env.IP_HASH_PEPPER),
        details: {
          isActive: center.isActive,
          exitCodeRotated: center.exitCodeRotated,
        },
      });
      return c.json({ ok: true, center });
    } catch (err) {
      return handleRouteError(c, err);
    }
  }
);

adminRoutes.post(
  "/certificates/:id/revoke",
  validateJson(adminRevokeCertificateSchema),
  async (c) => {
    const ctx = c.get("tenantContext")!;
    const idOrCert = c.req.param("id").trim();
    if (!idOrCert) {
      return c.json(
        { error: "Certificate identifier is required", requestId: c.get("requestId") },
        400
      );
    }

    const { reason } = c.req.valid("json");
    const repo = new AdminRepository(c.env.DB);
    const auditRepo = new AuditRepository(c.env.DB);

    try {
      const revoked = await repo.revokeCertificate(ctx, idOrCert, reason);
      await auditRepo.record({
        actorUserId: ctx.userId,
        actorRole: ctx.role,
        action: "admin.certificate_revoked",
        resourceType: "determination",
        resourceId: revoked.determinationId,
        ipHash: hashClientIp(getClientIp(c), c.env.IP_HASH_PEPPER),
        details: { certificateNumber: revoked.certificateNumber },
      });
      return c.json({ ok: true, ...revoked });
    } catch (err) {
      return handleRouteError(c, err);
    }
  }
);

adminRoutes.get("/audit", validateQuery(adminAuditQuerySchema), async (c) => {
  const query = c.req.valid("query");
  const auditRepo = new AuditRepository(c.env.DB);
  try {
    const result = await auditRepo.listPaginated(query);
    return c.json(result);
  } catch (err) {
    return handleRouteError(c, err);
  }
});

adminRoutes.get("/audit/verify", async (c) => {
  const auditRepo = new AuditRepository(c.env.DB);
  try {
    const result = await auditRepo.verifyChain();
    return c.json(result);
  } catch (err) {
    return handleRouteError(c, err);
  }
});
