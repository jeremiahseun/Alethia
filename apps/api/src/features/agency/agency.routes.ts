import {
  agencyRosterQuerySchema,
  agencySlotsQuerySchema,
  createAssessmentSchema,
  createOfficerSchema,
  csvImportSchema,
  updateOfficerSchema,
  uuidSchema,
} from "@alethia/shared";
import { Hono } from "hono";
import { z } from "zod";
import type { AppEnv } from "../../env";
import { getClientIp, handleRouteError } from "../../lib/http";
import { validateJson, validateQuery } from "../../lib/validation";
import { requireRole } from "../../middleware/auth";
import { AgencyRepository } from "../../repositories/agency.repository";
import { AuditRepository } from "../../repositories/audit.repository";
import { hashClientIp } from "../../services/crypto";

export const agencyRoutes = new Hono<AppEnv>();

agencyRoutes.use("*", requireRole("agency"));

const assessmentsQuerySchema = z.object({
  status: z
    .enum(["all", "scheduled", "checked_in", "in_progress", "submitted", "reviewed"])
    .default("all"),
  search: z.string().trim().max(120).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

function parseCsvLine(line: string): string[] {
  const cells: string[] = [];
  let current = "";
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === "," && !inQuotes) {
      cells.push(current.trim());
      current = "";
    } else {
      current += ch;
    }
  }
  cells.push(current.trim());
  return cells;
}

function parseBooleanCell(raw: string | undefined, defaultVal: boolean): boolean {
  if (!raw || raw.trim() === "") return defaultVal;
  const val = raw.trim().toLowerCase();
  if (val === "true" || val === "1" || val === "yes") return true;
  if (val === "false" || val === "0" || val === "no") return false;
  return defaultVal;
}

agencyRoutes.get("/overview", async (c) => {
  const ctx = c.get("tenantContext")!;
  const repo = new AgencyRepository(c.env.DB);
  try {
    const overview = await repo.getOverview(ctx);
    return c.json(overview);
  } catch (err) {
    return handleRouteError(c, err);
  }
});

agencyRoutes.get("/officers", validateQuery(agencyRosterQuerySchema), async (c) => {
  const ctx = c.get("tenantContext")!;
  const query = c.req.valid("query");
  const repo = new AgencyRepository(c.env.DB);
  try {
    const roster = await repo.listRoster(ctx, query);
    return c.json(roster);
  } catch (err) {
    return handleRouteError(c, err);
  }
});

agencyRoutes.post("/officers", validateJson(createOfficerSchema), async (c) => {
  const ctx = c.get("tenantContext")!;
  const input = c.req.valid("json");
  const repo = new AgencyRepository(c.env.DB);
  const auditRepo = new AuditRepository(c.env.DB);

  try {
    const officer = await repo.createOfficer(ctx, input);
    await auditRepo.record({
      actorUserId: ctx.userId,
      actorRole: ctx.role,
      action: "agency.officer_created",
      resourceType: "officer",
      resourceId: officer.id,
      ipHash: hashClientIp(getClientIp(c), c.env.IP_HASH_PEPPER),
      details: { agencyId: ctx.agencyId },
    });
    return c.json({ officer }, 201);
  } catch (err) {
    return handleRouteError(c, err);
  }
});

agencyRoutes.patch("/officers/:id", validateJson(updateOfficerSchema), async (c) => {
  const ctx = c.get("tenantContext")!;
  const officerId = c.req.param("id");
  const parsedId = uuidSchema.safeParse(officerId);
  if (!parsedId.success) {
    return c.json(
      { error: "Invalid officer ID", requestId: c.get("requestId") },
      400
    );
  }

  const input = c.req.valid("json");
  const repo = new AgencyRepository(c.env.DB);
  const auditRepo = new AuditRepository(c.env.DB);

  try {
    const officer = await repo.updateOfficer(ctx, parsedId.data, input);
    await auditRepo.record({
      actorUserId: ctx.userId,
      actorRole: ctx.role,
      action: "agency.officer_updated",
      resourceType: "officer",
      resourceId: officer.id,
      ipHash: hashClientIp(getClientIp(c), c.env.IP_HASH_PEPPER),
      details: { agencyId: ctx.agencyId },
    });
    return c.json({ officer });
  } catch (err) {
    return handleRouteError(c, err);
  }
});

agencyRoutes.post(
  "/officers/import",
  validateJson(csvImportSchema),
  async (c) => {
    const ctx = c.get("tenantContext")!;
    const { csvText } = c.req.valid("json");
    const lines = csvText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l.length > 0);

    if (lines.length === 0) {
      return c.json(
        { error: "CSV payload contains no rows", requestId: c.get("requestId") },
        400
      );
    }

    const firstCells = parseCsvLine(lines[0] ?? "").map((s) =>
      s.toLowerCase().replace(/[\s_-]+/g, "")
    );
    const hasHeader =
      firstCells.includes("fullname") || firstCells.includes("servicenumber");

    const dataLines = hasHeader ? lines.slice(1) : lines;
    if (dataLines.length > 500) {
      return c.json(
        {
          error: "Maximum 500 rows per CSV import batch",
          requestId: c.get("requestId"),
        },
        400
      );
    }

    const validRows: Array<z.infer<typeof createOfficerSchema>> = [];
    const errors: Array<{ row: number; error: string }> = [];

    dataLines.forEach((line, idx) => {
      const rowNum = hasHeader ? idx + 2 : idx + 1;
      const cells = parseCsvLine(line);
      const trackRaw = (cells[3] ?? "field").trim().toLowerCase();
      const assignmentTrack = trackRaw === "desk" ? "desk" : "field";
      const firearmAuthorized = parseBooleanCell(
        cells[4],
        assignmentTrack === "field"
      );

      const parsed = createOfficerSchema.safeParse({
        fullName: cells[0] ?? "",
        serviceNumber: cells[1] ?? "",
        rank: cells[2] ?? "",
        assignmentTrack,
        firearmAuthorized,
      });

      if (!parsed.success) {
        errors.push({
          row: rowNum,
          error: parsed.error.issues[0]?.message ?? "Invalid CSV row",
        });
      } else {
        validRows.push(parsed.data);
      }
    });

    const repo = new AgencyRepository(c.env.DB);
    const auditRepo = new AuditRepository(c.env.DB);

    try {
      const result = await repo.bulkInsertOfficers(ctx, validRows);
      await auditRepo.record({
        actorUserId: ctx.userId,
        actorRole: ctx.role,
        action: "agency.officers_imported",
        resourceType: "officer",
        resourceId: ctx.agencyId,
        ipHash: hashClientIp(getClientIp(c), c.env.IP_HASH_PEPPER),
        details: {
          createdCount: result.createdCount,
          skippedCount: result.skippedCount,
          errorCount: errors.length,
        },
      });
      return c.json({
        createdCount: result.createdCount,
        skippedCount: result.skippedCount,
        errors,
      });
    } catch (err) {
      return handleRouteError(c, err);
    }
  }
);

agencyRoutes.get("/centers", async (c) => {
  const repo = new AgencyRepository(c.env.DB);
  try {
    const items = await repo.listActiveCenters();
    return c.json({ items });
  } catch (err) {
    return handleRouteError(c, err);
  }
});

agencyRoutes.get(
  "/centers/:id/slots",
  validateQuery(agencySlotsQuerySchema),
  async (c) => {
    const centerId = c.req.param("id");
    const parsedId = uuidSchema.safeParse(centerId);
    if (!parsedId.success) {
      return c.json(
        { error: "Invalid centre ID", requestId: c.get("requestId") },
        400
      );
    }

    const { date } = c.req.valid("query");
    const repo = new AgencyRepository(c.env.DB);
    try {
      const slots = await repo.getCenterSlots(parsedId.data, date);
      return c.json(slots);
    } catch (err) {
      return handleRouteError(c, err);
    }
  }
);

agencyRoutes.get(
  "/assessments",
  validateQuery(assessmentsQuerySchema),
  async (c) => {
    const ctx = c.get("tenantContext")!;
    const query = c.req.valid("query");
    const repo = new AgencyRepository(c.env.DB);
    try {
      const result = await repo.listAssessments(ctx, query);
      return c.json(result);
    } catch (err) {
      return handleRouteError(c, err);
    }
  }
);

agencyRoutes.post(
  "/assessments",
  validateJson(createAssessmentSchema),
  async (c) => {
    const ctx = c.get("tenantContext")!;
    const input = c.req.valid("json");
    const repo = new AgencyRepository(c.env.DB);
    const auditRepo = new AuditRepository(c.env.DB);

    try {
      const assessment = await repo.createAssessment(ctx, input);
      await auditRepo.record({
        actorUserId: ctx.userId,
        actorRole: ctx.role,
        action: "agency.assessment_created",
        resourceType: "assessment",
        resourceId: assessment.id,
        ipHash: hashClientIp(getClientIp(c), c.env.IP_HASH_PEPPER),
        details: { centerId: assessment.centerId, assessmentType: assessment.assessmentType },
      });
      return c.json({ assessment }, 201);
    } catch (err) {
      return handleRouteError(c, err);
    }
  }
);
