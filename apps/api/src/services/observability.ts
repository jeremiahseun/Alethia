import {
  ObservabilityService,
  type IObservabilityAdapter,
  type ObsContext,
  type ObsLevel,
} from "@alethia/shared";
import type { Bindings } from "../env";

export class ConsoleJsonAdapter implements IObservabilityAdapter {
  captureException(err: unknown, ctx: ObsContext): void {
    console.error(
      JSON.stringify({
        ts: new Date().toISOString(),
        type: "exception",
        source: ctx.source,
        requestId: ctx.requestId,
        route: ctx.route,
        role: ctx.role,
        err,
      })
    );
  }

  captureMessage(level: ObsLevel, msg: string, ctx: ObsContext): void {
    const fn = level === "error" ? console.error : console.log;
    fn(
      JSON.stringify({
        ts: new Date().toISOString(),
        type: "message",
        level,
        source: ctx.source,
        requestId: ctx.requestId,
        route: ctx.route,
        msg,
      })
    );
  }

  track(
    event: string,
    props: Record<string, string | number | boolean>,
    ctx: ObsContext
  ): void {
    console.log(
      JSON.stringify({
        ts: new Date().toISOString(),
        type: "event",
        event,
        source: ctx.source,
        requestId: ctx.requestId,
        route: ctx.route,
        props,
      })
    );
  }

  recordMetric(
    name: string,
    value: number,
    unit: "ms" | "count" | "bytes",
    tags?: Record<string, string>
  ): void {
    console.log(
      JSON.stringify({
        ts: new Date().toISOString(),
        type: "metric",
        name,
        value,
        unit,
        tags,
      })
    );
  }
}

export interface WaitUntilContext {
  waitUntil(promise: Promise<unknown>): void;
}

export class D1SelfHostedAdapter implements IObservabilityAdapter {
  private readonly db: D1Database;
  private readonly executionCtx?: WaitUntilContext;

  constructor(db: D1Database, executionCtx?: WaitUntilContext) {
    this.db = db;
    this.executionCtx = executionCtx;
  }

  private schedule(promise: Promise<unknown>): void {
    const safe = promise.catch(() => undefined);
    if (this.executionCtx) {
      this.executionCtx.waitUntil(safe);
    }
  }

  captureException(err: unknown, ctx: ObsContext): void {
    const nowIso = new Date().toISOString();
    let message = "Unexpected server error";
    let stackScrubbed: string | null = null;

    if (err && typeof err === "object") {
      const record = err as Record<string, unknown>;
      if (typeof record.message === "string" && record.message.length > 0) {
        message = record.message.slice(0, 1000);
      }
      if (typeof record.stack === "string" && record.stack.length > 0) {
        stackScrubbed = record.stack.slice(0, 4000);
      }
    } else if (typeof err === "string" && err.length > 0) {
      message = err.slice(0, 1000);
    }

    this.schedule(
      this.db
        .prepare(
          `INSERT INTO system_errors (id, source, level, message, stack_scrubbed, route, request_id, created_at)
           VALUES (?, ?, 'error', ?, ?, ?, ?, ?)`
        )
        .bind(
          crypto.randomUUID(),
          ctx.source,
          message,
          stackScrubbed,
          ctx.route ?? null,
          ctx.requestId ?? null,
          nowIso
        )
        .run()
    );
  }

  captureMessage(level: ObsLevel, msg: string, ctx: ObsContext): void {
    const nowIso = new Date().toISOString();
    this.schedule(
      this.db
        .prepare(
          `INSERT INTO system_errors (id, source, level, message, stack_scrubbed, route, request_id, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .bind(
          crypto.randomUUID(),
          ctx.source,
          level,
          msg.slice(0, 1000),
          typeof ctx.extra?.stack === "string" ? ctx.extra.stack.slice(0, 4000) : null,
          ctx.route ?? null,
          ctx.requestId ?? null,
          nowIso
        )
        .run()
    );
  }

  track(
    event: string,
    props: Record<string, string | number | boolean>,
    ctx: ObsContext
  ): void {
    const nowIso = new Date().toISOString();
    const durationMs =
      typeof props.durationMs === "number" ? Math.round(props.durationMs) : null;
    const statusCode =
      typeof props.statusCode === "number" ? Math.round(props.statusCode) : null;
    const tags = {
      source: ctx.source,
      ...(ctx.route ? { route: ctx.route } : {}),
      ...props,
    };

    this.schedule(
      this.db
        .prepare(
          `INSERT INTO system_events (id, event_name, duration_ms, status_code, tags_json, created_at)
           VALUES (?, ?, ?, ?, ?, ?)`
        )
        .bind(
          crypto.randomUUID(),
          event.slice(0, 120),
          durationMs,
          statusCode,
          JSON.stringify(tags),
          nowIso
        )
        .run()
    );
  }

  recordMetric(
    name: string,
    value: number,
    unit: "ms" | "count" | "bytes",
    tags?: Record<string, string>
  ): void {
    const nowIso = new Date().toISOString();
    this.schedule(
      this.db
        .prepare(
          `INSERT INTO system_events (id, event_name, duration_ms, status_code, tags_json, created_at)
           VALUES (?, ?, ?, NULL, ?, ?)`
        )
        .bind(
          crypto.randomUUID(),
          `metric:${name}`.slice(0, 120),
          unit === "ms" ? Math.round(value) : null,
          JSON.stringify({ value, unit, ...(tags ?? {}) }),
          nowIso
        )
        .run()
    );
  }
}

export function createObservability(
  env: Pick<Bindings, "DB" | "OBS_ERROR_DRIVER" | "OBS_ANALYTICS_DRIVER">,
  executionCtx?: WaitUntilContext
): ObservabilityService {
  const adapters: IObservabilityAdapter[] = [new ConsoleJsonAdapter()];
  if (
    env.OBS_ERROR_DRIVER === "self" ||
    env.OBS_ANALYTICS_DRIVER === "self"
  ) {
    adapters.push(new D1SelfHostedAdapter(env.DB, executionCtx));
  }
  return new ObservabilityService(adapters);
}
