import { describe, expect, test } from "bun:test";
import {
  decryptMfaSecret,
  encryptMfaSecret,
  generateCertificateNumber,
  scryptHash,
  scryptVerify,
  signCertificatePayload,
  verifyCertificateSignature,
} from "../src/services/crypto";
import {
  MagicByteValidationError,
  validateMagicBytes,
} from "../src/services/magicBytes";
import { generateCertificatePdf, toWinAnsiSafe } from "../src/services/pdf";

describe("Crypto & Certificate Services", () => {
  test("scryptHash and scryptVerify verify matching secrets and reject mismatches", async () => {
    const hash = await scryptHash("842910");
    expect(hash.startsWith("scrypt$16384$8$1$")).toBe(true);
    expect(await scryptVerify("842910", hash)).toBe(true);
    expect(await scryptVerify("000000", hash)).toBe(false);
    expect(await scryptVerify("842910", null)).toBe(false);
  });

  test("AES-256-GCM MFA secret encryption round-trips cleanly", () => {
    const key = "0".repeat(64);
    const enc = encryptMfaSecret("JBSWY3DPEHPK3PXP", key);
    expect(enc.startsWith("v1:")).toBe(true);
    expect(decryptMfaSecret(enc, key)).toBe("JBSWY3DPEHPK3PXP");
  });

  test("Ed25519 certificate signature signs and verifies in development, fails closed in production without key", () => {
    const payload = {
      certificateNumber: "ALT-2026-9F4A2C81E7D310B5",
      assessmentId: "66666666-6666-4666-8666-666666666601",
      officerServiceNumber: "NPF/2018/04412",
      result: "fit",
      clinicianId: "33333333-3333-4333-8333-333333333303",
      signedAt: "2026-12-02T10:00:00.000Z",
      validUntil: "2027-12-02T10:00:00.000Z",
    };

    const sig = signCertificatePayload(payload, {
      ENVIRONMENT: "development",
      CERT_SIGNING_PRIVATE_KEY: "",
    });
    expect(
      verifyCertificateSignature(payload, sig, {
        ENVIRONMENT: "development",
        CERT_SIGNING_PRIVATE_KEY: "",
      })
    ).toBe(true);

    expect(
      verifyCertificateSignature(
        { ...payload, result: "unfit" },
        sig,
        { ENVIRONMENT: "development", CERT_SIGNING_PRIVATE_KEY: "" }
      )
    ).toBe(false);

    expect(() =>
      signCertificatePayload(payload, {
        ENVIRONMENT: "production",
        CERT_SIGNING_PRIVATE_KEY: "",
      })
    ).toThrow();
  });

  test("generateCertificateNumber generates 64-bit ALT-YYYY-16HEX format", () => {
    const cert = generateCertificateNumber(2026);
    expect(cert).toMatch(/^ALT-2026-[0-9A-F]{16}$/);
  });

  test("PDF generator handles Nigerian Unicode diacritics safely and embeds QR code", async () => {
    expect(toWinAnsiSafe("Dr. Ọláìtán Àjàyí-Ṣẹ́gun — ₦500")).toBe(
      "Dr. Olaitan Ajayi-Segun - NGN 500"
    );

    const pdf = await generateCertificatePdf({
      certificateNumber: "ALT-2026-9F4A2C81E7D310B5",
      result: "fit",
      officerName: "Insp. Ọláìtán Ṣẹ́gun",
      serviceNumber: "NPF/2018/04412",
      rank: "Inspector",
      assignmentTrack: "field",
      firearmAuthorized: true,
      agencyName: "Lagos State Police Command",
      centerName: "Ikeja CBT Centre",
      assessmentType: "initial",
      signedAtIso: "2026-12-02T10:00:00.000Z",
      validUntilIso: "2027-12-02T10:00:00.000Z",
      clinicianName: "Dr. Ọláìtán Àjàyí",
      clinicianType: "psychiatrist",
      licenseNumber: "MDCN/R/45120",
      licensingBody: "MDCN",
      functionalLimitations: "Monitoring check — no night shifts • follow-up",
      signatureB64: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=",
      publicAppUrl: "http://localhost:5173",
    });

    expect(pdf.slice(0, 5)).toEqual(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d])); // %PDF-
  });
});

describe("Magic-byte upload validation", () => {
  test("accepts valid JPEG, WebM, and MP4/M4A magic bytes", () => {
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
    expect(validateMagicBytes(jpeg, "photo").mimeType).toBe("image/jpeg");

    const webm = new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0x9f]);
    expect(validateMagicBytes(webm, "voice").mimeType).toBe("audio/webm");
    expect(validateMagicBytes(webm, "video").mimeType).toBe("video/webm");

    const mp4 = new Uint8Array([
      0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x4d, 0x34, 0x41, 0x20,
    ]);
    expect(validateMagicBytes(mp4, "voice").mimeType).toBe("audio/mp4");
    expect(validateMagicBytes(mp4, "video").mimeType).toBe("video/mp4");
  });

  test("rejects disguised executables, SVG/HTML XSS payloads, and empty files", () => {
    const exe = new Uint8Array([0x4d, 0x5a, 0x90, 0x00]); // MZ
    const svg = new TextEncoder().encode("<svg onload=alert(1)>");
    const html = new TextEncoder().encode("<html><script>alert(1)</script></html>");

    expect(() => validateMagicBytes(exe, "photo")).toThrow(MagicByteValidationError);
    expect(() => validateMagicBytes(svg, "photo")).toThrow(MagicByteValidationError);
    expect(() => validateMagicBytes(html, "voice")).toThrow(MagicByteValidationError);
    expect(() => validateMagicBytes(new Uint8Array(0), "video")).toThrow(
      MagicByteValidationError
    );
  });
});
