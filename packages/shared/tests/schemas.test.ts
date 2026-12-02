import { describe, expect, test } from "bun:test";
import {
  adminInviteRequestSchema,
  clinicalSignRequestSchema,
  createOfficerSchema,
  unlockPinRequestSchema,
} from "../src/schemas";

describe("Shared Zod schemas", () => {
  test("normalizes spaced 6-digit PINs cleanly", () => {
    const parsed = unlockPinRequestSchema.parse({ pin: "482 916" });
    expect(parsed.pin).toBe("482916");
  });

  test("rejects malformed service numbers", () => {
    expect(() =>
      createOfficerSchema.parse({
        fullName: "Musa Garba",
        serviceNumber: "NPF 2023 bad!",
        rank: "Sergeant",
      })
    ).toThrow();
  });

  test("requires attestation on clinical sign", () => {
    expect(() =>
      clinicalSignRequestSchema.parse({
        result: "fit",
        notes: "Cleared for active duty.",
        attested: false,
      })
    ).toThrow();
  });

  test("validates discriminated admin invites", () => {
    const ok = adminInviteRequestSchema.parse({
      kind: "clinician",
      name: "Dr Tolu Bankole",
      email: "tolu.bankole@alethia.ng",
      clinicianType: "psychologist",
      licenseNumber: "NACCP/2021/0881",
      licensingBody: "NACCP",
      licenceChecked: false,
    });
    expect(ok.kind).toBe("clinician");
  });
});
