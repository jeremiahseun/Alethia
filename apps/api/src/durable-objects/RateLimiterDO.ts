import type { Bindings } from "../env";

interface RateLimitState {
  failures: number[];
  lockedUntil: number;
}

interface LimitActionBody {
  windowMs: number;
  maxAttempts: number;
  lockMs: number;
}

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSec: number;
}

const STATE_KEY = "rate_limit_state";

export class RateLimiterDO implements DurableObject {
  private readonly ctx: DurableObjectState;

  constructor(ctx: DurableObjectState, _env: Bindings) {
    this.ctx = ctx;
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname;

    if (request.method !== "POST") {
      return Response.json({ error: "Method not allowed" }, { status: 405 });
    }

    if (path === "/reset") {
      await this.ctx.blockConcurrencyWhile(async () => {
        await this.ctx.storage.deleteAll();
        await this.ctx.storage.deleteAlarm();
      });
      return Response.json({ ok: true });
    }

    const body = (await request.json()) as LimitActionBody;
    const now = Date.now();

    const result = await this.ctx.blockConcurrencyWhile(async (): Promise<RateLimitResult> => {
      const existing = (await this.ctx.storage.get<RateLimitState>(STATE_KEY)) ?? {
        failures: [],
        lockedUntil: 0,
      };

      const windowStart = now - body.windowMs;
      const pruned = existing.failures.filter((ts) => ts > windowStart);

      if (existing.lockedUntil > now) {
        if (pruned.length !== existing.failures.length) {
          await this.ctx.storage.put(STATE_KEY, {
            failures: pruned,
            lockedUntil: existing.lockedUntil,
          });
        }
        return {
          allowed: false,
          remaining: 0,
          retryAfterSec: Math.max(1, Math.ceil((existing.lockedUntil - now) / 1000)),
        };
      }

      if (path === "/check") {
        if (pruned.length !== existing.failures.length || existing.lockedUntil > 0) {
          await this.ctx.storage.put(STATE_KEY, {
            failures: pruned,
            lockedUntil: 0,
          });
        }
        const remaining = Math.max(0, body.maxAttempts - pruned.length);
        return {
          allowed: pruned.length < body.maxAttempts,
          remaining,
          retryAfterSec: 0,
        };
      }

      if (path === "/consume") {
        if (pruned.length >= body.maxAttempts) {
          const lockedUntil = now + body.lockMs;
          await this.ctx.storage.put(STATE_KEY, {
            failures: pruned,
            lockedUntil,
          });
          await this.ctx.storage.setAlarm(lockedUntil + 1000);
          return {
            allowed: false,
            remaining: 0,
            retryAfterSec: Math.max(1, Math.ceil(body.lockMs / 1000)),
          };
        }

        const nextFailures = [...pruned, now];
        await this.ctx.storage.put(STATE_KEY, {
          failures: nextFailures,
          lockedUntil: 0,
        });
        await this.ctx.storage.setAlarm(now + body.windowMs + 1000);
        return {
          allowed: true,
          remaining: Math.max(0, body.maxAttempts - nextFailures.length),
          retryAfterSec: 0,
        };
      }

      if (path === "/fail") {
        const nextFailures = [...pruned, now];
        const hitLimit = nextFailures.length >= body.maxAttempts;
        const lockedUntil = hitLimit ? now + body.lockMs : 0;
        await this.ctx.storage.put(STATE_KEY, {
          failures: nextFailures,
          lockedUntil,
        });
        const cleanupAt = Math.max(lockedUntil, now + body.windowMs) + 1000;
        await this.ctx.storage.setAlarm(cleanupAt);
        return {
          allowed: !hitLimit,
          remaining: Math.max(0, body.maxAttempts - nextFailures.length),
          retryAfterSec: hitLimit ? Math.max(1, Math.ceil(body.lockMs / 1000)) : 0,
        };
      }

      throw new Error(`Unsupported RateLimiterDO action: ${path}`);
    });

    return Response.json(result);
  }

  async alarm(): Promise<void> {
    await this.ctx.storage.deleteAll();
  }
}
