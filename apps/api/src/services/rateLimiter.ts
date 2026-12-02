import type { RateLimitResult } from "../durable-objects/RateLimiterDO";
import type { Bindings } from "../env";
import { sha256Hex } from "./crypto";

export type RateLimitScope =
  | "LOGIN_IP"
  | "LOGIN_EMAIL"
  | "MFA_USER"
  | "VERIFY_IP"
  | "PIN_STATION"
  | "STAFF_EXIT"
  | "TELEMETRY_IP";

interface ScopePolicy {
  maxAttempts: number;
  windowMs: number;
  lockMs: number;
}

const SCOPE_POLICIES: Record<RateLimitScope, ScopePolicy> = {
  LOGIN_IP: { maxAttempts: 20, windowMs: 15 * 60_000, lockMs: 15 * 60_000 },
  LOGIN_EMAIL: { maxAttempts: 5, windowMs: 15 * 60_000, lockMs: 15 * 60_000 },
  MFA_USER: { maxAttempts: 5, windowMs: 10 * 60_000, lockMs: 15 * 60_000 },
  VERIFY_IP: { maxAttempts: 30, windowMs: 60_000, lockMs: 2 * 60_000 },
  PIN_STATION: { maxAttempts: 5, windowMs: 15 * 60_000, lockMs: 15 * 60_000 },
  STAFF_EXIT: { maxAttempts: 5, windowMs: 15 * 60_000, lockMs: 5 * 60_000 },
  TELEMETRY_IP: { maxAttempts: 60, windowMs: 60_000, lockMs: 5 * 60_000 },
};

export class RateLimiterService {
  private readonly namespace: DurableObjectNamespace;

  constructor(env: Pick<Bindings, "RATE_LIMITER">) {
    this.namespace = env.RATE_LIMITER;
  }

  private getStub(scope: RateLimitScope, key: string): DurableObjectStub {
    const id = this.namespace.idFromName(`${scope}:${sha256Hex(key)}`);
    return this.namespace.get(id);
  }

  private async call(
    scope: RateLimitScope,
    key: string,
    action: "/consume" | "/check" | "/fail" | "/reset"
  ): Promise<RateLimitResult> {
    const stub = this.getStub(scope, key);
    const policy = SCOPE_POLICIES[scope];
    const response = await stub.fetch(`https://rate-limiter.internal${action}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: action === "/reset" ? "{}" : JSON.stringify(policy),
    });

    if (action === "/reset") {
      return { allowed: true, remaining: policy.maxAttempts, retryAfterSec: 0 };
    }

    return (await response.json()) as RateLimitResult;
  }

  async consume(scope: RateLimitScope, key: string): Promise<RateLimitResult> {
    return this.call(scope, key, "/consume");
  }

  async check(scope: RateLimitScope, key: string): Promise<RateLimitResult> {
    return this.call(scope, key, "/check");
  }

  async recordFailure(scope: RateLimitScope, key: string): Promise<RateLimitResult> {
    return this.call(scope, key, "/fail");
  }

  async reset(scope: RateLimitScope, key: string): Promise<void> {
    await this.call(scope, key, "/reset");
  }
}
