import { zValidator } from "@hono/zod-validator";
import type { Context } from "hono";
import type { z } from "zod";
import type { AppEnv } from "../env";

function formatValidationFailure(
  c: Context<AppEnv>,
  issues: ReadonlyArray<{ message: string }>
): Response {
  const first = issues[0];
  return c.json(
    {
      error: first?.message ?? "Invalid request input",
      code: "VALIDATION_ERROR",
      requestId: c.get("requestId"),
    },
    400
  );
}

export function validateJson<T extends z.ZodType>(schema: T) {
  return zValidator("json", schema, (result, c) => {
    if (!result.success) {
      return formatValidationFailure(c as unknown as Context<AppEnv>, result.error.issues);
    }
    return undefined;
  });
}

export function validateQuery<T extends z.ZodType>(schema: T) {
  return zValidator("query", schema, (result, c) => {
    if (!result.success) {
      return formatValidationFailure(c as unknown as Context<AppEnv>, result.error.issues);
    }
    return undefined;
  });
}
