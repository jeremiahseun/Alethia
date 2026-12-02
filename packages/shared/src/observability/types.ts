export type ObsLevel = "info" | "warn" | "error";

export interface ObsContext {
  source: "api" | "web";
  requestId?: string;
  route?: string;
  userId?: string;
  role?: string;
  extra?: Record<string, string | number | boolean | null>;
}

export interface IErrorTracker {
  captureException(err: unknown, ctx: ObsContext): Promise<void> | void;
  captureMessage(level: ObsLevel, msg: string, ctx: ObsContext): Promise<void> | void;
}

export interface IAnalyticsProvider {
  track(
    event: string,
    props: Record<string, string | number | boolean>,
    ctx: ObsContext
  ): Promise<void> | void;
}

export interface IMonitoringProvider {
  recordMetric(
    name: string,
    value: number,
    unit: "ms" | "count" | "bytes",
    tags?: Record<string, string>
  ): Promise<void> | void;
}

export interface IObservabilityAdapter
  extends IErrorTracker,
    IAnalyticsProvider,
    IMonitoringProvider {
  flush?(): Promise<void>;
}
