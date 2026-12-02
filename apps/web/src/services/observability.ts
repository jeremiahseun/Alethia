import {
  ClinicalPiiScrubber,
  ObservabilityService,
  type IObservabilityAdapter,
  type ObsContext,
  type ObsLevel,
} from "@alethia/shared";
import React from "react";

type TelemetryWireItem =
  | {
      kind: "error";
      level: ObsLevel;
      message: string;
      stack?: string;
      route?: string;
    }
  | {
      kind: "event";
      eventName: string;
      durationMs?: number;
      statusCode?: number;
      tags?: Record<string, string>;
    };

const MAX_BATCH_SIZE = 25;
const FLUSH_INTERVAL_MS = 10_000;

function toStringTags(
  props: Record<string, string | number | boolean>
): Record<string, string> {
  const tags: Record<string, string> = {};
  for (const [key, val] of Object.entries(props)) {
    if (key === "durationMs" || key === "statusCode") continue;
    tags[key.slice(0, 40)] = String(val).slice(0, 120);
  }
  return tags;
}

export class WebTelemetryAdapter implements IObservabilityAdapter {
  private queue: TelemetryWireItem[] = [];
  private isFlushing = false;

  private enqueue(item: TelemetryWireItem): void {
    if (this.queue.length >= MAX_BATCH_SIZE * 2) {
      this.queue.shift();
    }
    this.queue.push(item);
    if (this.queue.length >= MAX_BATCH_SIZE) {
      void this.flush();
    }
  }

  captureException(err: unknown, ctx: ObsContext): void {
    let message = "Unexpected client error";
    let stack: string | undefined;

    if (err && typeof err === "object") {
      const record = err as Record<string, unknown>;
      if (typeof record.message === "string" && record.message.length > 0) {
        message = record.message;
      }
      if (typeof record.stack === "string" && record.stack.length > 0) {
        stack = record.stack;
      }
    } else if (typeof err === "string" && err.length > 0) {
      message = err;
    }

    const cleanMessage = ClinicalPiiScrubber.scrubString(message).slice(0, 1000);
    const cleanStack = stack
      ? ClinicalPiiScrubber.scrubString(stack).slice(0, 4000)
      : undefined;
    const cleanRoute = ctx.route
      ? ClinicalPiiScrubber.normalizeRoute(ctx.route).slice(0, 256)
      : undefined;

    this.enqueue({
      kind: "error",
      level: "error",
      message: cleanMessage || "Unexpected client error",
      ...(cleanStack ? { stack: cleanStack } : {}),
      ...(cleanRoute ? { route: cleanRoute } : {}),
    });
  }

  captureMessage(level: ObsLevel, msg: string, ctx: ObsContext): void {
    const cleanMessage = ClinicalPiiScrubber.scrubString(msg).slice(0, 1000);
    if (!cleanMessage) return;

    const cleanRoute = ctx.route
      ? ClinicalPiiScrubber.normalizeRoute(ctx.route).slice(0, 256)
      : undefined;

    this.enqueue({
      kind: "error",
      level,
      message: cleanMessage,
      ...(cleanRoute ? { route: cleanRoute } : {}),
    });
  }

  track(
    event: string,
    props: Record<string, string | number | boolean>,
    _ctx: ObsContext
  ): void {
    const cleanEvent = ClinicalPiiScrubber.scrubString(event).trim().slice(0, 120);
    if (!cleanEvent) return;

    const durationMs =
      typeof props.durationMs === "number" && Number.isFinite(props.durationMs)
        ? Math.min(3_600_000, Math.max(0, Math.round(props.durationMs)))
        : undefined;
    const statusCode =
      typeof props.statusCode === "number" &&
      Number.isInteger(props.statusCode) &&
      props.statusCode >= 100 &&
      props.statusCode <= 599
        ? props.statusCode
        : undefined;
    const tags = toStringTags(props);

    this.enqueue({
      kind: "event",
      eventName: cleanEvent,
      ...(durationMs !== undefined ? { durationMs } : {}),
      ...(statusCode !== undefined ? { statusCode } : {}),
      ...(Object.keys(tags).length > 0 ? { tags } : {}),
    });
  }

  recordMetric(
    name: string,
    value: number,
    unit: "ms" | "count" | "bytes",
    tags?: Record<string, string>
  ): void {
    const cleanName = ClinicalPiiScrubber.scrubString(name).trim().slice(0, 100);
    if (!cleanName) return;

    this.enqueue({
      kind: "event",
      eventName: `metric:${cleanName}`,
      ...(unit === "ms" && Number.isFinite(value)
        ? { durationMs: Math.min(3_600_000, Math.max(0, Math.round(value))) }
        : {}),
      tags: {
        unit,
        value: String(value).slice(0, 40),
        ...(tags ?? {}),
      },
    });
  }

  async flush(): Promise<void> {
    if (this.isFlushing || this.queue.length === 0) return;
    if (typeof navigator !== "undefined" && !navigator.onLine) return;

    this.isFlushing = true;
    const batch = this.queue.splice(0, MAX_BATCH_SIZE);

    try {
      await fetch("/api/telemetry/ingest", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ items: batch }),
        keepalive: true,
      });
    } catch {
      // Telemetry failures must never disrupt clinical or officer workflows
    } finally {
      this.isFlushing = false;
    }
  }
}

const telemetryAdapter = new WebTelemetryAdapter();
export const observability = new ObservabilityService([telemetryAdapter]);

/**
 * Registers global browser error/rejection handlers and periodic telemetry
 * flushes, returning a teardown function that removes all listeners.
 */
export function initGlobalErrorHandlers(
  obs: ObservabilityService = observability
): () => void {
  if (typeof window === "undefined") {
    return () => undefined;
  }

  const onError = (event: ErrorEvent): void => {
    const err = event.error ?? new Error(event.message || "Uncaught error");
    void obs.captureException(err, {
      source: "web",
      route: window.location.pathname,
    });
  };

  const onUnhandledRejection = (event: PromiseRejectionEvent): void => {
    void obs.captureException(event.reason, {
      source: "web",
      route: window.location.pathname,
    });
  };

  const onVisibilityChange = (): void => {
    if (document.visibilityState === "hidden") {
      void obs.flush();
    }
  };

  const intervalId = window.setInterval(() => {
    void obs.flush();
  }, FLUSH_INTERVAL_MS);

  window.addEventListener("error", onError);
  window.addEventListener("unhandledrejection", onUnhandledRejection);
  document.addEventListener("visibilitychange", onVisibilityChange);

  return () => {
    window.clearInterval(intervalId);
    window.removeEventListener("error", onError);
    window.removeEventListener("unhandledrejection", onUnhandledRejection);
    document.removeEventListener("visibilitychange", onVisibilityChange);
  };
}

interface ErrorBoundaryProps {
  children: React.ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
}

export class AppErrorBoundary extends React.Component<
  ErrorBoundaryProps,
  ErrorBoundaryState
> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError(): ErrorBoundaryState {
    return { hasError: true };
  }

  override componentDidCatch(error: Error): void {
    const route =
      typeof window !== "undefined" ? window.location.pathname : undefined;
    void observability.captureException(error, {
      source: "web",
      route,
    });
    void observability.flush();
  }

  private handleReset = (): void => {
    this.setState({ hasError: false });
  };

  private handleReload = (): void => {
    if (typeof window !== "undefined") {
      window.location.reload();
    }
  };

  override render(): React.ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return React.createElement(
      "div",
      {
        role: "alert",
        style: {
          minHeight: "100vh",
          backgroundColor: "#F5F3EE",
          color: "#1A1C1E",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          padding: "24px",
        },
      },
      React.createElement(
        "div",
        {
          style: {
            width: "100%",
            maxWidth: "460px",
            backgroundColor: "#FFFFFF",
            border: "1px solid #DEDAD1",
            borderRadius: "8px",
            padding: "32px",
          },
        },
        React.createElement(
          "h1",
          {
            style: {
              margin: 0,
              fontFamily: "'Source Serif 4', Georgia, serif",
              fontWeight: 600,
              fontSize: "26px",
              lineHeight: 1.2,
            },
          },
          "Something went wrong"
        ),
        React.createElement(
          "p",
          {
            style: {
              margin: "12px 0 24px",
              color: "#4D5257",
              fontSize: "15px",
            },
          },
          "The page hit an unexpected error. Try resuming or reload the window."
        ),
        React.createElement(
          "div",
          { style: { display: "flex", gap: "12px", flexWrap: "wrap" } },
          React.createElement(
            "button",
            {
              type: "button",
              onClick: this.handleReset,
              style: {
                minHeight: "44px",
                padding: "0 18px",
                borderRadius: "6px",
                border: 0,
                backgroundColor: "#2B4596",
                color: "#FFFFFF",
                fontWeight: 600,
                fontSize: "15px",
                cursor: "pointer",
              },
            },
            "Try again"
          ),
          React.createElement(
            "button",
            {
              type: "button",
              onClick: this.handleReload,
              style: {
                minHeight: "44px",
                padding: "0 18px",
                borderRadius: "6px",
                border: "1px solid #9A9C9E",
                backgroundColor: "#FFFFFF",
                color: "#1A1C1E",
                fontWeight: 600,
                fontSize: "15px",
                cursor: "pointer",
              },
            },
            "Reload page"
          )
        )
      )
    );
  }
}
