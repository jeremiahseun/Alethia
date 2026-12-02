import type { ClinicalEvaluation } from "@alethia/shared";
import type { Bindings, ClinicianType } from "../env";

export type DeterminationResult = "fit" | "fit_monitoring" | "needs_review" | "unfit";

export class ClinicalPolicyError extends Error {
  readonly status: 400 | 403;

  constructor(status: 400 | 403, message: string) {
    super(message);
    this.name = "ClinicalPolicyError";
    this.status = status;
  }
}

export class ClinicalPolicyService {
  private readonly allowPsychologistFinalFit: boolean;
  readonly strictClinicianAssignment: boolean;

  constructor(
    env: Pick<
      Bindings,
      "ALLOW_PSYCHOLOGIST_FINAL_FIT" | "STRICT_CLINICIAN_ASSIGNMENT"
    >
  ) {
    this.allowPsychologistFinalFit = env.ALLOW_PSYCHOLOGIST_FINAL_FIT === "true";
    this.strictClinicianAssignment = env.STRICT_CLINICIAN_ASSIGNMENT === "true";
  }

  canSignFit(clinicianType: ClinicianType | null): boolean {
    if (clinicianType === "psychiatrist") return true;
    if (clinicianType === "psychologist") return this.allowPsychologistFinalFit;
    return false;
  }

  requiresOverrideJustification(evaluation: ClinicalEvaluation): boolean {
    const totalFlags = evaluation.highFlags + evaluation.moderateFlags;
    return evaluation.tier === "URGENT" || totalFlags >= 5;
  }

  assertCanSign(params: {
    clinicianType: ClinicianType | null;
    result: DeterminationResult;
    evaluation: ClinicalEvaluation;
    overrideJustification?: string | null;
  }): void {
    const { clinicianType, result, evaluation, overrideJustification } = params;

    if (!clinicianType) {
      throw new ClinicalPolicyError(
        403,
        "Clinician specialty must be configured before signing determinations."
      );
    }

    if (result === "fit" && !this.canSignFit(clinicianType)) {
      throw new ClinicalPolicyError(
        403,
        "Final Fit certificates require an MDCN-registered Psychiatrist under current clinical policy. You may sign 'needs_review' to escalate or 'fit_monitoring'/'unfit'."
      );
    }

    const clearingOutcome = result === "fit" || result === "fit_monitoring";
    if (clearingOutcome && this.requiresOverrideJustification(evaluation)) {
      const trimmed = overrideJustification?.trim() ?? "";
      if (trimmed.length < 20) {
        throw new ClinicalPolicyError(
          400,
          "Override justification of at least 20 characters is required when clearing an URGENT or high-flag (>=5 flags) assessment."
        );
      }
    }
  }
}
