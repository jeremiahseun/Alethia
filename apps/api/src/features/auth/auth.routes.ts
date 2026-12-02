import {
  formatDateTimeWAT,
  inviteAcceptRequestSchema,
  loginRequestSchema,
  mfaRecoveryRequestSchema,
  mfaSetupConfirmSchema,
  mfaVerifyRequestSchema,
  resetConfirmSchema,
  resetRequestSchema,
} from "@alethia/shared";
import { Hono } from "hono";
import { getCookie } from "hono/cookie";
import * as OTPAuth from "otpauth";
import type { AppEnv } from "../../env";
import {
  SESSION_COOKIE_NAME,
  SESSION_TTL_SECONDS,
  clearSessionCookie,
  getClientIp,
  setSessionCookie,
} from "../../lib/http";
import { validateJson } from "../../lib/validation";
import { AuditRepository } from "../../repositories/audit.repository";
import { AuthRepository, toAuthUser } from "../../repositories/auth.repository";
import {
  decryptMfaSecret,
  encryptMfaSecret,
  generateRecoveryCodes,
  hashClientIp,
  normalizeRecoveryCode,
  randomTokenHex,
  scryptHash,
  scryptVerify,
  sha256Hex,
} from "../../services/crypto";
import { createEmailService } from "../../services/email";
import { RateLimiterService } from "../../services/rateLimiter";

export const authRoutes = new Hono<AppEnv>();

function verifyTotpCode(
  email: string,
  secretBase32: string,
  code: string
): boolean {
  const totp = new OTPAuth.TOTP({
    issuer: "Alethia",
    label: email,
    algorithm: "SHA1",
    digits: 6,
    period: 30,
    secret: OTPAuth.Secret.fromBase32(secretBase32),
  });
  return totp.validate({ token: code, window: 1 }) !== null;
}

authRoutes.post("/login", validateJson(loginRequestSchema), async (c) => {
  const { email, password } = c.req.valid("json");
  const normalizedEmail = email.trim().toLowerCase();
  const clientIp = getClientIp(c);
  const ipHash = hashClientIp(clientIp, c.env.IP_HASH_PEPPER);
  const limiter = new RateLimiterService(c.env);
  const auditRepo = new AuditRepository(c.env.DB);
  const requestId = c.get("requestId");

  const ipLimit = await limiter.consume("LOGIN_IP", clientIp);
  if (!ipLimit.allowed) {
    c.header("Retry-After", String(ipLimit.retryAfterSec));
    return c.json(
      {
        error: "Too many login attempts from this network. Please wait and try again.",
        requestId,
      },
      429
    );
  }

  const emailLimit = await limiter.check("LOGIN_EMAIL", normalizedEmail);
  if (!emailLimit.allowed) {
    c.header("Retry-After", String(emailLimit.retryAfterSec));
    return c.json(
      {
        error: "Account temporarily locked after failed login attempts.",
        requestId,
      },
      429
    );
  }

  const authRepo = new AuthRepository(c.env.DB);
  const user = await authRepo.findUserByEmail(normalizedEmail);

  // Constant-time password check even when user does not exist or is invited
  const passwordValid = await scryptVerify(password, user?.passwordHash ?? null);

  if (
    !user ||
    !user.passwordHash ||
    !user.isActive ||
    user.accountStatus === "suspended" ||
    user.accountStatus === "invited" ||
    !passwordValid
  ) {
    await limiter.recordFailure("LOGIN_EMAIL", normalizedEmail);
    await auditRepo.record({
      actorUserId: user?.id ?? null,
      actorRole: user?.role ?? null,
      action: "auth.login_failed",
      resourceType: "user",
      resourceId: user?.id ?? null,
      ipHash,
      details: { reason: !user ? "unknown_email" : "invalid_credentials_or_status" },
    });
    return c.json({ error: "Invalid email or password", requestId }, 401);
  }

  await limiter.reset("LOGIN_EMAIL", normalizedEmail);

  const rawSessionToken = randomTokenHex(32);
  const tokenHash = sha256Hex(rawSessionToken);
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const expiresAtIso = new Date(
    nowMs + SESSION_TTL_SECONDS * 1000
  ).toISOString();

  const requiresMfaRole = user.role === "clinician" || user.role === "admin";
  const mfaRequired = user.mfaEnabled;
  const mfaSetupRequired = requiresMfaRole && !user.mfaEnabled;
  const mfaVerified = !mfaRequired && !mfaSetupRequired;

  await authRepo.createSession({
    tokenHash,
    userId: user.id,
    mfaVerified,
    ipHash,
    userAgent: c.req.header("user-agent") ?? "unknown",
    nowIso,
    expiresAtIso,
  });

  setSessionCookie(c, rawSessionToken);

  await auditRepo.record({
    actorUserId: user.id,
    actorRole: user.role,
    action: "auth.login",
    resourceType: "session",
    resourceId: user.id,
    ipHash,
    details: { mfaRequired, mfaSetupRequired },
  });

  const obs = c.get("obs");
  if (obs) {
    await obs.track(
      "auth.login",
      { role: user.role, mfaRequired },
      { source: "api", requestId, route: "/api/auth/login", userId: user.id, role: user.role }
    );
  }

  return c.json({
    mfaRequired,
    mfaSetupRequired,
    user: toAuthUser(user, mfaVerified),
  });
});

authRoutes.post("/mfa/verify", validateJson(mfaVerifyRequestSchema), async (c) => {
  const ctx = c.get("tenantContext");
  const requestId = c.get("requestId");
  if (!ctx) {
    return c.json({ error: "Authentication required", requestId }, 401);
  }

  const limiter = new RateLimiterService(c.env);
  const mfaLimit = await limiter.check("MFA_USER", ctx.userId);
  if (!mfaLimit.allowed) {
    c.header("Retry-After", String(mfaLimit.retryAfterSec));
    return c.json(
      { error: "Too many MFA verification failures. Try again later.", requestId },
      429
    );
  }

  const authRepo = new AuthRepository(c.env.DB);
  const auditRepo = new AuditRepository(c.env.DB);
  const ipHash = hashClientIp(getClientIp(c), c.env.IP_HASH_PEPPER);

  const user = await authRepo.findUserById(ctx.userId);
  if (!user || !user.mfaEnabled || !user.mfaSecretEnc) {
    return c.json({ error: "MFA is not configured for this account", requestId }, 400);
  }

  const { code } = c.req.valid("json");
  const secretBase32 = decryptMfaSecret(user.mfaSecretEnc, c.env.MFA_ENCRYPTION_KEY);
  const valid = verifyTotpCode(user.email, secretBase32, code);

  if (!valid) {
    await limiter.recordFailure("MFA_USER", ctx.userId);
    await auditRepo.record({
      actorUserId: ctx.userId,
      actorRole: ctx.role,
      action: "auth.mfa_failed",
      resourceType: "user",
      resourceId: ctx.userId,
      ipHash,
    });
    return c.json({ error: "Invalid authenticator code", requestId }, 401);
  }

  await limiter.reset("MFA_USER", ctx.userId);
  const nowIso = new Date().toISOString();
  await authRepo.markSessionMfaVerified(ctx.sessionTokenHash, nowIso);
  await auditRepo.record({
    actorUserId: ctx.userId,
    actorRole: ctx.role,
    action: "auth.mfa_verified",
    resourceType: "session",
    resourceId: ctx.userId,
    ipHash,
  });

  return c.json({
    ok: true,
    user: toAuthUser(user, true),
  });
});

authRoutes.post(
  "/mfa/recovery",
  validateJson(mfaRecoveryRequestSchema),
  async (c) => {
    const ctx = c.get("tenantContext");
    const requestId = c.get("requestId");
    if (!ctx) {
      return c.json({ error: "Authentication required", requestId }, 401);
    }

    const limiter = new RateLimiterService(c.env);
    const mfaLimit = await limiter.check("MFA_USER", ctx.userId);
    if (!mfaLimit.allowed) {
      c.header("Retry-After", String(mfaLimit.retryAfterSec));
      return c.json(
        { error: "Too many MFA attempts. Try again later.", requestId },
        429
      );
    }

    const { recoveryCode } = c.req.valid("json");
    const normalized = normalizeRecoveryCode(recoveryCode);
    const codeHash = sha256Hex(normalized);
    const nowIso = new Date().toISOString();

    const authRepo = new AuthRepository(c.env.DB);
    const auditRepo = new AuditRepository(c.env.DB);
    const ipHash = hashClientIp(getClientIp(c), c.env.IP_HASH_PEPPER);

    const consumed = await authRepo.consumeMfaRecoveryCode({
      userId: ctx.userId,
      codeHash,
      sessionTokenHash: ctx.sessionTokenHash,
      nowIso,
    });

    if (!consumed) {
      await limiter.recordFailure("MFA_USER", ctx.userId);
      await auditRepo.record({
        actorUserId: ctx.userId,
        actorRole: ctx.role,
        action: "auth.mfa_recovery_failed",
        resourceType: "user",
        resourceId: ctx.userId,
        ipHash,
      });
      return c.json(
        { error: "Invalid or already used recovery code", requestId },
        401
      );
    }

    await limiter.reset("MFA_USER", ctx.userId);
    const user = await authRepo.findUserById(ctx.userId);
    if (!user) {
      return c.json({ error: "User not found", requestId }, 404);
    }

    await auditRepo.record({
      actorUserId: ctx.userId,
      actorRole: ctx.role,
      action: "auth.mfa_recovery_used",
      resourceType: "user",
      resourceId: ctx.userId,
      ipHash,
    });

    return c.json({
      ok: true,
      user: toAuthUser(user, true),
    });
  }
);

authRoutes.post("/mfa/setup", async (c) => {
  const ctx = c.get("tenantContext");
  const requestId = c.get("requestId");
  if (!ctx) {
    return c.json({ error: "Authentication required", requestId }, 401);
  }
  if (ctx.mfaEnabled && !ctx.mfaVerified) {
    return c.json(
      {
        error: "Multi-factor authentication verification is required",
        code: "MFA_REQUIRED",
        requestId,
      },
      403
    );
  }

  const secret = new OTPAuth.Secret({ size: 20 });
  const totp = new OTPAuth.TOTP({
    issuer: "Alethia",
    label: ctx.email,
    algorithm: "SHA1",
    digits: 6,
    period: 30,
    secret,
  });

  return c.json({
    secret: secret.base32,
    otpauthUri: totp.toString(),
  });
});

authRoutes.post(
  "/mfa/confirm",
  validateJson(mfaSetupConfirmSchema),
  async (c) => {
    const ctx = c.get("tenantContext");
    const requestId = c.get("requestId");
    if (!ctx) {
      return c.json({ error: "Authentication required", requestId }, 401);
    }
    if (ctx.mfaEnabled && !ctx.mfaVerified) {
      return c.json(
        {
          error: "Multi-factor authentication verification is required",
          code: "MFA_REQUIRED",
          requestId,
        },
        403
      );
    }

    const { secret, code } = c.req.valid("json");
    const cleanSecret = secret.replace(/\s+/g, "").toUpperCase();
    let valid: boolean;
    try {
      valid = verifyTotpCode(ctx.email, cleanSecret, code);
    } catch {
      valid = false;
    }

    if (!valid) {
      return c.json(
        { error: "Invalid verification code for this authenticator secret", requestId },
        400
      );
    }

    const mfaSecretEnc = encryptMfaSecret(cleanSecret, c.env.MFA_ENCRYPTION_KEY);
    const recoveryCodes = generateRecoveryCodes(8);
    const recoveryCodeHashes = recoveryCodes.map((rc) =>
      sha256Hex(normalizeRecoveryCode(rc))
    );
    const nowIso = new Date().toISOString();

    const authRepo = new AuthRepository(c.env.DB);
    await authRepo.enableMfaWithRecoveryCodes({
      userId: ctx.userId,
      sessionTokenHash: ctx.sessionTokenHash,
      mfaSecretEnc,
      recoveryCodeHashes,
      nowIso,
    });

    const user = await authRepo.findUserById(ctx.userId);
    const auditRepo = new AuditRepository(c.env.DB);
    await auditRepo.record({
      actorUserId: ctx.userId,
      actorRole: ctx.role,
      action: "auth.mfa_enabled",
      resourceType: "user",
      resourceId: ctx.userId,
      ipHash: hashClientIp(getClientIp(c), c.env.IP_HASH_PEPPER),
    });

    return c.json({
      ok: true,
      recoveryCodes,
      user: user ? toAuthUser(user, true) : null,
    });
  }
);

authRoutes.post("/logout", async (c) => {
  const rawToken = getCookie(c, SESSION_COOKIE_NAME);
  if (rawToken) {
    const tokenHash = sha256Hex(rawToken);
    const authRepo = new AuthRepository(c.env.DB);
    const session = await authRepo.findSessionWithUser(tokenHash);
    await authRepo.deleteSession(tokenHash);

    const auditRepo = new AuditRepository(c.env.DB);
    await auditRepo.record({
      actorUserId: session?.userId ?? null,
      actorRole: session?.user.role ?? null,
      action: "auth.logout",
      resourceType: "session",
      resourceId: session?.userId ?? null,
      ipHash: hashClientIp(getClientIp(c), c.env.IP_HASH_PEPPER),
    });
  }

  clearSessionCookie(c);
  return c.json({ ok: true });
});

authRoutes.get("/me", async (c) => {
  const ctx = c.get("tenantContext");
  const requestId = c.get("requestId");
  if (!ctx) {
    return c.json({ error: "Authentication required", requestId }, 401);
  }

  return c.json({
    user: toAuthUser(
      {
        id: ctx.userId,
        email: ctx.email,
        name: ctx.name,
        role: ctx.role,
        clinicianType: ctx.clinicianType,
        licenseNumber: ctx.licenseNumber,
        licensingBody: ctx.licensingBody,
        place: ctx.place,
        agencyId: ctx.agencyId,
        centerId: ctx.centerId,
        mfaEnabled: ctx.mfaEnabled,
        accountStatus: ctx.accountStatus,
      },
      ctx.mfaVerified
    ),
  });
});

authRoutes.post(
  "/invite/accept",
  validateJson(inviteAcceptRequestSchema),
  async (c) => {
    const requestId = c.get("requestId");
    const clientIp = getClientIp(c);
    const limiter = new RateLimiterService(c.env);
    const ipLimit = await limiter.consume("LOGIN_IP", clientIp);
    if (!ipLimit.allowed) {
      c.header("Retry-After", String(ipLimit.retryAfterSec));
      return c.json({ error: "Too many requests. Please wait.", requestId }, 429);
    }

    const { token, password } = c.req.valid("json");
    const tokenHash = sha256Hex(token);
    const nowIso = new Date().toISOString();

    const authRepo = new AuthRepository(c.env.DB);
    const found = await authRepo.findValidInviteByTokenHash(tokenHash, nowIso);
    if (
      !found ||
      found.user.accountStatus !== "invited" ||
      !found.user.isActive
    ) {
      return c.json(
        { error: "Invitation token is invalid or has expired", requestId },
        400
      );
    }

    const passwordHash = await scryptHash(password);
    const nextStatus =
      found.user.role === "clinician" && !found.user.licenceVerifiedAt
        ? "pending_licence"
        : "active";

    await authRepo.acceptInvite({
      tokenHash,
      userId: found.user.id,
      passwordHash,
      nextStatus,
      nowIso,
    });

    const auditRepo = new AuditRepository(c.env.DB);
    await auditRepo.record({
      actorUserId: found.user.id,
      actorRole: found.user.role,
      action: "auth.invite_accepted",
      resourceType: "user",
      resourceId: found.user.id,
      ipHash: hashClientIp(clientIp, c.env.IP_HASH_PEPPER),
      details: { accountStatus: nextStatus },
    });

    return c.json({
      ok: true,
      accountStatus: nextStatus,
    });
  }
);

authRoutes.post("/reset/request", validateJson(resetRequestSchema), async (c) => {
  const requestId = c.get("requestId");
  const clientIp = getClientIp(c);
  const limiter = new RateLimiterService(c.env);
  const ipLimit = await limiter.consume("LOGIN_IP", clientIp);
  if (!ipLimit.allowed) {
    c.header("Retry-After", String(ipLimit.retryAfterSec));
    return c.json({ error: "Too many requests. Please wait.", requestId }, 429);
  }

  const { email } = c.req.valid("json");
  const authRepo = new AuthRepository(c.env.DB);
  const user = await authRepo.findUserByEmail(email);
  const ipHash = hashClientIp(clientIp, c.env.IP_HASH_PEPPER);

  if (user && user.isActive && user.accountStatus === "active" && user.passwordHash) {
    const rawToken = randomTokenHex(32);
    const tokenHash = sha256Hex(rawToken);
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const expiresAtIso = new Date(nowMs + 15 * 60_000).toISOString();

    await authRepo.createPasswordResetToken({
      tokenHash,
      userId: user.id,
      expiresAtIso,
      nowIso,
    });

    const emailService = createEmailService(c.env);
    const resetUrl = `${c.env.PUBLIC_APP_URL.replace(/\/+$/, "")}/auth/reset?token=${rawToken}`;
    await emailService.sendPasswordResetEmail({
      toEmail: user.email,
      recipientName: user.name,
      resetUrl,
      expiresAtWAT: formatDateTimeWAT(expiresAtIso),
    });

    const auditRepo = new AuditRepository(c.env.DB);
    await auditRepo.record({
      actorUserId: user.id,
      actorRole: user.role,
      action: "auth.reset_requested",
      resourceType: "user",
      resourceId: user.id,
      ipHash,
    });
  }

  return c.json({
    ok: true,
    message:
      "If an active account exists for that email address, a password reset link has been issued.",
  });
});

authRoutes.post("/reset/confirm", validateJson(resetConfirmSchema), async (c) => {
  const requestId = c.get("requestId");
  const clientIp = getClientIp(c);
  const limiter = new RateLimiterService(c.env);
  const ipLimit = await limiter.consume("LOGIN_IP", clientIp);
  if (!ipLimit.allowed) {
    c.header("Retry-After", String(ipLimit.retryAfterSec));
    return c.json({ error: "Too many requests. Please wait.", requestId }, 429);
  }

  const { token, password } = c.req.valid("json");
  const tokenHash = sha256Hex(token);
  const nowIso = new Date().toISOString();

  const authRepo = new AuthRepository(c.env.DB);
  const found = await authRepo.findValidResetToken(tokenHash, nowIso);
  if (!found || !found.user.isActive || found.user.accountStatus === "suspended") {
    return c.json(
      { error: "Password reset token is invalid or has expired", requestId },
      400
    );
  }

  const passwordHash = await scryptHash(password);
  await authRepo.confirmPasswordReset({
    tokenHash,
    userId: found.user.id,
    passwordHash,
    nowIso,
  });

  const auditRepo = new AuditRepository(c.env.DB);
  await auditRepo.record({
    actorUserId: found.user.id,
    actorRole: found.user.role,
    action: "auth.reset_confirmed",
    resourceType: "user",
    resourceId: found.user.id,
    ipHash: hashClientIp(clientIp, c.env.IP_HASH_PEPPER),
  });

  return c.json({ ok: true });
});
