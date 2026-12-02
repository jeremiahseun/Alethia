import type { AuthUser } from "@alethia/shared";
import { apiFetch } from "../../services/http";

export type UserRole = AuthUser["role"];

export interface LoginResponse {
  mfaRequired: boolean;
  mfaSetupRequired?: boolean;
  user: AuthUser;
}

export interface MfaVerifyResponse {
  ok: boolean;
  user: AuthUser;
}

export interface MfaSetupResponse {
  secret: string;
  otpauthUri: string;
}

export interface MfaConfirmResponse {
  ok: boolean;
  recoveryCodes: string[];
  user: AuthUser | null;
}

export interface InviteAcceptResponse {
  ok: boolean;
  accountStatus: "active" | "pending_licence";
}

export interface ResetRequestResponse {
  ok: boolean;
  message: string;
}

export function roleHomePath(role: UserRole): string {
  switch (role) {
    case "agency":
      return "/agency";
    case "proctor":
      return "/proctor";
    case "clinician":
      return "/clinical";
    case "admin":
      return "/admin";
  }
}

export function loginRequest(payload: {
  email: string;
  password: string;
}): Promise<LoginResponse> {
  return apiFetch<LoginResponse>("/api/auth/login", {
    method: "POST",
    body: JSON.stringify(payload),
    skipAuthRedirect: true,
  });
}

export function verifyMfaCode(code: string): Promise<MfaVerifyResponse> {
  return apiFetch<MfaVerifyResponse>("/api/auth/mfa/verify", {
    method: "POST",
    body: JSON.stringify({ code }),
    skipAuthRedirect: true,
  });
}

export function verifyMfaRecoveryCode(
  recoveryCode: string
): Promise<MfaVerifyResponse> {
  return apiFetch<MfaVerifyResponse>("/api/auth/mfa/recovery", {
    method: "POST",
    body: JSON.stringify({ recoveryCode }),
    skipAuthRedirect: true,
  });
}

export function requestMfaSetup(): Promise<MfaSetupResponse> {
  return apiFetch<MfaSetupResponse>("/api/auth/mfa/setup", {
    method: "POST",
  });
}

export function confirmMfaSetup(payload: {
  secret: string;
  code: string;
}): Promise<MfaConfirmResponse> {
  return apiFetch<MfaConfirmResponse>("/api/auth/mfa/confirm", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function fetchCurrentUser(): Promise<{ user: AuthUser }> {
  return apiFetch<{ user: AuthUser }>("/api/auth/me");
}

export function acceptInvite(payload: {
  token: string;
  password: string;
}): Promise<InviteAcceptResponse> {
  return apiFetch<InviteAcceptResponse>("/api/auth/invite/accept", {
    method: "POST",
    body: JSON.stringify(payload),
    skipAuthRedirect: true,
  });
}

export function requestPasswordReset(
  email: string
): Promise<ResetRequestResponse> {
  return apiFetch<ResetRequestResponse>("/api/auth/reset/request", {
    method: "POST",
    body: JSON.stringify({ email }),
    skipAuthRedirect: true,
  });
}

export function confirmPasswordReset(payload: {
  token: string;
  password: string;
}): Promise<{ ok: boolean }> {
  return apiFetch<{ ok: boolean }>("/api/auth/reset/confirm", {
    method: "POST",
    body: JSON.stringify(payload),
    skipAuthRedirect: true,
  });
}
