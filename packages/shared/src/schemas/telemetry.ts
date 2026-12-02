import { z } from "zod";

export const telemetryItemSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("error"),
    level: z.enum(["info", "warn", "error"]),
    message: z.string().trim().min(1).max(1000),
    stack: z.string().max(4000).optional(),
    route: z.string().max(256).optional(),
  }),
  z.object({
    kind: z.literal("event"),
    eventName: z.string().trim().min(1).max(120),
    durationMs: z.number().int().min(0).max(3_600_000).optional(),
    statusCode: z.number().int().min(100).max(599).optional(),
    tags: z.record(z.string().max(40), z.string().max(120)).optional(),
  }),
]);

export const telemetryIngestSchema = z.object({
  items: z.array(telemetryItemSchema).min(1).max(25),
});
