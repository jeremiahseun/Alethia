const FORBIDDEN_KEYS = new Set([
  "password",
  "passwordhash",
  "password_hash",
  "token",
  "tokenhash",
  "token_hash",
  "cookie",
  "set-cookie",
  "authorization",
  "x-station-unlock",
  "pin",
  "pinhash",
  "pin_hash",
  "notes",
  "clinicalnotes",
  "answer",
  "answers",
  "fullname",
  "full_name",
  "servicenumber",
  "service_number",
  "mfasecret",
  "mfa_secret",
  "mfa_secret_enc",
  "requestbody",
  "staffexitcode",
  "staff_exit_code",
]);

const EMAIL_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const SERVICE_NO_RE = /\b[A-Z]{2,6}\/\d{2,4}\/\d{2,8}\b/gi;
const CERT_ID_RE = /\bALT-\d{4}-[A-Z0-9]{4,16}\b/gi;
const AUTH_PIN_RE = /\b(pin|code|otp)\s*[:=]\s*["']?\d{6}["']?/gi;
const LONG_TOKEN_RE = /\b[a-f0-9]{32,}\b/gi;
const BEARER_RE = /Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi;

const UUID_SEG_RE =
  /\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?=\/|$)/gi;

export class ClinicalPiiScrubber {
  static scrubString(input: string): string {
    return input
      .replace(BEARER_RE, "Bearer [token]")
      .replace(EMAIL_RE, "[email]")
      .replace(SERVICE_NO_RE, "[service-no]")
      .replace(CERT_ID_RE, "[cert-id]")
      .replace(AUTH_PIN_RE, "$1=[pin]")
      .replace(LONG_TOKEN_RE, "[token]");
  }

  static normalizeRoute(route: string): string {
    return route
      .replace(/\/api\/verify\/ALT-\d{4}-[A-Z0-9]{4,16}/gi, "/api/verify/:certId")
      .replace(/\/api\/files\/(photos|voice|videos|certificates)\/[^/?#]+/gi, "/api/files/$1/:key")
      .replace(/\/api\/invite\/[^/?#]+/gi, "/api/invite/:token")
      .replace(UUID_SEG_RE, "/:id");
  }

  static scrub(value: unknown, depth = 0): unknown {
    if (depth > 8) return "[truncated]";
    if (value === null || value === undefined) return value;
    if (typeof value === "string") return this.scrubString(value);
    if (typeof value === "number" || typeof value === "boolean") return value;
    if (value instanceof Error) {
      return {
        name: value.name,
        message: this.scrubString(value.message),
        stack: value.stack ? this.scrubString(value.stack) : undefined,
      };
    }
    if (Array.isArray(value)) {
      return value.map((item) => this.scrub(item, depth + 1));
    }
    if (typeof value === "object") {
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
        const lower = k.toLowerCase();
        if (FORBIDDEN_KEYS.has(lower)) {
          out[k] = "[redacted]";
          continue;
        }
        out[k] = lower === "route" && typeof v === "string"
          ? this.normalizeRoute(this.scrubString(v))
          : this.scrub(v, depth + 1);
      }
      return out;
    }
    return String(value);
  }
}
