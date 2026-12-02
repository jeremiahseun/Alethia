import { useAuthStore } from "../stores/authStore";

export class ApiError extends Error {
  readonly status: number;
  readonly code: string | undefined;
  readonly requestId: string | undefined;

  constructor(
    message: string,
    status: number,
    code?: string,
    requestId?: string
  ) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.requestId = requestId;
  }
}

export interface ApiFetchOptions extends RequestInit {
  skipAuthRedirect?: boolean;
}

const STAFF_ROUTE_PREFIXES = [
  "/agency",
  "/proctor",
  "/clinical",
  "/admin",
  "/mfa-setup",
];

type RedirectHandler = (path: string) => void;
let registeredRedirectHandler: RedirectHandler | null = null;

/** Registers an SPA navigation handler used for 401/403 session redirects. */
export function registerAuthRedirectHandler(
  handler: RedirectHandler | null
): void {
  registeredRedirectHandler = handler;
}

function isStaffRoute(pathname: string): boolean {
  return STAFF_ROUTE_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`)
  );
}

function redirectTo(target: string): void {
  if (registeredRedirectHandler) {
    registeredRedirectHandler(target);
    return;
  }
  window.location.assign(target);
}

interface ErrorPayload {
  error?: unknown;
  code?: unknown;
  requestId?: unknown;
}

async function parseErrorPayload(response: Response): Promise<ErrorPayload> {
  const contentType = response.headers.get("content-type") ?? "";
  if (!contentType.includes("application/json")) {
    return {};
  }
  try {
    const parsed: unknown = await response.json();
    if (parsed && typeof parsed === "object") {
      return parsed as ErrorPayload;
    }
    return {};
  } catch {
    return {};
  }
}

/**
 * Typed HTTP client for first-party API requests with cookie credentials
 * and automatic staff session redirect handling.
 */
export async function apiFetch<T>(
  path: string,
  options: ApiFetchOptions = {}
): Promise<T> {
  const { skipAuthRedirect = false, headers: rawHeaders, ...rest } = options;
  const headers = new Headers(rawHeaders);

  if (
    typeof rest.body === "string" &&
    !headers.has("Content-Type")
  ) {
    headers.set("Content-Type", "application/json");
  }

  const response = await fetch(path, {
    ...rest,
    headers,
    credentials: "include",
  });

  if (!response.ok) {
    const payload = await parseErrorPayload(response);
    const message =
      typeof payload.error === "string" && payload.error.length > 0
        ? payload.error
        : `Request failed (${response.status})`;
    const code = typeof payload.code === "string" ? payload.code : undefined;
    const requestId =
      typeof payload.requestId === "string" ? payload.requestId : undefined;

    if (!skipAuthRedirect && typeof window !== "undefined") {
      const currentPath = window.location.pathname;
      if (isStaffRoute(currentPath)) {
        if (response.status === 401) {
          useAuthStore.getState().clearUser();
          const target =
            code === "SESSION_IDLE_EXPIRED" ? "/auth?reason=idle" : "/auth";
          redirectTo(target);
        } else if (response.status === 403 && code === "MFA_SETUP_REQUIRED") {
          redirectTo("/mfa-setup");
        } else if (response.status === 403 && code === "MFA_REQUIRED") {
          redirectTo("/auth");
        }
      }
    }

    throw new ApiError(message, response.status, code, requestId);
  }

  if (response.status === 204) {
    return undefined as T;
  }

  const contentType = response.headers.get("content-type") ?? "";
  if (!contentType.includes("application/json")) {
    return (await response.text()) as T;
  }

  return (await response.json()) as T;
}
