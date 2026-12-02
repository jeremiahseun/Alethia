import { ClinicalPiiScrubber } from "./scrubber";
import type { IObservabilityAdapter, ObsContext, ObsLevel } from "./types";

export class ObservabilityService {
  private readonly adapters: IObservabilityAdapter[];

  constructor(adapters: IObservabilityAdapter[]) {
    this.adapters = adapters;
  }

  private scrubCtx(ctx: ObsContext): ObsContext {
    const scrubbedExtra = ctx.extra
      ? (ClinicalPiiScrubber.scrub(ctx.extra) as Record<string, string | number | boolean | null>)
      : undefined;
    return {
      source: ctx.source,
      requestId: ctx.requestId,
      route: ctx.route ? ClinicalPiiScrubber.normalizeRoute(ctx.route) : undefined,
      userId: ctx.userId,
      role: ctx.role,
      extra: scrubbedExtra,
    };
  }

  async captureException(err: unknown, ctx: ObsContext): Promise<void> {
    const scrubbedErr = ClinicalPiiScrubber.scrub(err);
    const cleanCtx = this.scrubCtx(ctx);
    await Promise.allSettled(
      this.adapters.map((a) => a.captureException(scrubbedErr, cleanCtx))
    );
  }

  async captureMessage(level: ObsLevel, msg: string, ctx: ObsContext): Promise<void> {
    const cleanMsg = ClinicalPiiScrubber.scrubString(msg);
    const cleanCtx = this.scrubCtx(ctx);
    await Promise.allSettled(
      this.adapters.map((a) => a.captureMessage(level, cleanMsg, cleanCtx))
    );
  }

  async track(
    event: string,
    props: Record<string, string | number | boolean>,
    ctx: ObsContext
  ): Promise<void> {
    const cleanProps = ClinicalPiiScrubber.scrub(props) as Record<
      string,
      string | number | boolean
    >;
    const cleanCtx = this.scrubCtx(ctx);
    await Promise.allSettled(
      this.adapters.map((a) => a.track(event, cleanProps, cleanCtx))
    );
  }

  async recordMetric(
    name: string,
    value: number,
    unit: "ms" | "count" | "bytes",
    tags?: Record<string, string>
  ): Promise<void> {
    const cleanTags = tags
      ? (ClinicalPiiScrubber.scrub(tags) as Record<string, string>)
      : undefined;
    await Promise.allSettled(
      this.adapters.map((a) => a.recordMetric(name, value, unit, cleanTags))
    );
  }

  async flush(): Promise<void> {
    await Promise.allSettled(
      this.adapters.map((a) => (a.flush ? a.flush() : Promise.resolve()))
    );
  }
}
