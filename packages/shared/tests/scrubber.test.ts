import { describe, expect, test } from "bun:test";
import { ClinicalPiiScrubber } from "../src/observability";

describe("ClinicalPiiScrubber", () => {
  test("redacts forbidden object keys recursively", () => {
    const scrubbed = ClinicalPiiScrubber.scrub({
      userId: "u-1",
      password: "SecretPassword1!",
      nested: {
        pin: "482916",
        fullName: "Ibrahim Musa",
        serviceNumber: "NPF/2016/01187",
        notes: "Confidential clinical note",
        answers: [{ questionId: 1, answer: "No" }],
        safeField: "ok",
      },
    }) as Record<string, unknown>;

    expect(scrubbed.password).toBe("[redacted]");
    const nested = scrubbed.nested as Record<string, unknown>;
    expect(nested.pin).toBe("[redacted]");
    expect(nested.fullName).toBe("[redacted]");
    expect(nested.serviceNumber).toBe("[redacted]");
    expect(nested.notes).toBe("[redacted]");
    expect(nested.answers).toBe("[redacted]");
    expect(nested.safeField).toBe("ok");
  });

  test("redacts emails, service numbers, cert IDs, PINs, and hex tokens in strings", () => {
    const raw =
      "User amaka.obi@alethia.ng failed for NPF/2016/01187 cert ALT-2026-9F4A2C81 pin=482916 token deadbeefdeadbeefdeadbeefdeadbeef";
    const clean = ClinicalPiiScrubber.scrubString(raw);
    expect(clean).not.toContain("amaka.obi@alethia.ng");
    expect(clean).not.toContain("NPF/2016/01187");
    expect(clean).not.toContain("ALT-2026-9F4A2C81");
    expect(clean).not.toContain("482916");
    expect(clean).not.toContain("deadbeefdeadbeefdeadbeefdeadbeef");
    expect(clean).toContain("[email]");
    expect(clean).toContain("[service-no]");
    expect(clean).toContain("[cert-id]");
    expect(clean).toContain("[pin]");
    expect(clean).toContain("[token]");
  });

  test("normalizes dynamic UUID, cert, and file routes", () => {
    expect(ClinicalPiiScrubber.normalizeRoute("/api/verify/ALT-2026-9F4A2C81")).toBe(
      "/api/verify/:certId"
    );
    expect(
      ClinicalPiiScrubber.normalizeRoute(
        "/api/clinical/cases/550e8400-e29b-41d4-a716-446655440000"
      )
    ).toBe("/api/clinical/cases/:id");
    expect(
      ClinicalPiiScrubber.normalizeRoute("/api/files/videos/abc-123.webm")
    ).toBe("/api/files/videos/:key");
  });
});
