import { formatDateWAT, type VerifyResponse } from "@alethia/shared";
import { eq } from "drizzle-orm";
import { createDb, type AppDb } from "../db/client";
import {
  agencies,
  assessments,
  determinations,
  officers,
  users,
} from "../db/schema";

export class VerifyRepository {
  private readonly db: AppDb;

  constructor(d1: D1Database) {
    this.db = createDb(d1);
  }

  async lookupCertificate(certificateNumber: string): Promise<VerifyResponse> {
    const normalized = certificateNumber.trim().toUpperCase();
    const rows = await this.db
      .select({
        det: determinations,
        officer: officers,
        agency: agencies,
        clinician: users,
      })
      .from(determinations)
      .innerJoin(assessments, eq(determinations.assessmentId, assessments.id))
      .innerJoin(officers, eq(assessments.officerId, officers.id))
      .innerJoin(agencies, eq(officers.agencyId, agencies.id))
      .innerJoin(users, eq(determinations.clinicianId, users.id))
      .where(eq(determinations.certificateNumber, normalized))
      .limit(1);

    const found = rows[0];
    if (!found) {
      return {
        status: "not_found",
        certificateNumber: normalized,
      };
    }

    const clinicianRoleLabel =
      found.clinician.clinicianType === "psychiatrist"
        ? "Consultant Psychiatrist"
        : "Clinical Psychologist";
    const clinicianLabel = `${found.clinician.name} (${clinicianRoleLabel}${found.clinician.licenseNumber ? `, ${found.clinician.licenseNumber}` : ""})`;

    let status: VerifyResponse["status"] = "valid";
    if (found.det.revokedAt) {
      status = "revoked";
    } else if (
      found.det.validUntil &&
      new Date(found.det.validUntil).getTime() < Date.now()
    ) {
      status = "expired";
    }

    return {
      status,
      certificateNumber: normalized,
      officerName: found.officer.fullName,
      rank: found.officer.rank,
      serviceNumber: found.officer.serviceNumber,
      agencyName: found.agency.name,
      issuedOnWAT: formatDateWAT(found.det.signedAt),
      validUntilWAT: found.det.validUntil
        ? formatDateWAT(found.det.validUntil)
        : undefined,
      revokedOnWAT: found.det.revokedAt
        ? formatDateWAT(found.det.revokedAt)
        : undefined,
      clinicianLabel,
    };
  }
}
