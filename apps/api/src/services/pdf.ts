import { formatDateTimeWAT, formatDateWAT } from "@alethia/shared";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import QRCode from "qrcode";

const CHAR_REPLACEMENTS: Record<string, string> = {
  "₦": "NGN ",
  "—": "-",
  "–": "-",
  "’": "'",
  "‘": "'",
  "“": '"',
  "”": '"',
  "…": "...",
  "·": "-",
  "•": "*",
  "ọ": "o",
  "Ọ": "O",
  "ẹ": "e",
  "Ẹ": "E",
  "ṣ": "s",
  "Ṣ": "S",
  "ị": "i",
  "Ị": "I",
  "ụ": "u",
  "Ụ": "U",
  "ṅ": "n",
  "Ṅ": "N",
  "ƙ": "k",
  "Ƙ": "K",
  "ɗ": "d",
  "Ɗ": "D",
  "ɓ": "b",
  "Ɓ": "B",
  "ƴ": "y",
  "Ƴ": "Y",
};

export function toWinAnsiSafe(input: string): string {
  let out = input.normalize("NFKD");
  out = out.replace(/[\u0300-\u036f]/g, "");
  out = out.replace(
    /[₦—–’‘“”…·•ọỌẹẸṣṢịỊụỤṅṄƙƘɗƊɓƁƴƳ]/g,
    (ch) => CHAR_REPLACEMENTS[ch] ?? ""
  );
  // Strip any remaining characters outside WinAnsi printable range
  return out.replace(/[^\x20-\x7E\xA0-\xFF]/g, "?");
}

function wrapTextLines(text: string, maxChars: number): string[] {
  const safe = toWinAnsiSafe(text).trim();
  if (!safe) return [];
  const words = safe.split(/\s+/);
  const lines: string[] = [];
  let current = "";
  for (const word of words) {
    if (current.length === 0) {
      current = word;
    } else if (current.length + 1 + word.length <= maxChars) {
      current += ` ${word}`;
    } else {
      lines.push(current);
      current = word;
    }
  }
  if (current.length > 0) lines.push(current);
  return lines;
}

export interface CertificatePdfInput {
  certificateNumber: string;
  result: "fit" | "fit_monitoring";
  officerName: string;
  serviceNumber: string;
  rank: string;
  assignmentTrack: "field" | "desk";
  firearmAuthorized: boolean;
  agencyName: string;
  centerName: string;
  assessmentType: string;
  signedAtIso: string;
  validUntilIso: string;
  clinicianName: string;
  clinicianType: "psychiatrist" | "psychologist";
  licenseNumber: string;
  licensingBody: string;
  functionalLimitations: string | null;
  signatureB64: string;
  publicAppUrl: string;
}

export async function generateCertificatePdf(
  input: CertificatePdfInput
): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle(`Alethia Fitness Certificate ${input.certificateNumber}`);
  doc.setAuthor("Chorus Technology Limited - Alethia Platform");
  doc.setSubject("Psychological Fitness-for-Duty Certificate");

  const page = doc.addPage([595.28, 841.89]); // A4
  const fontRegular = await doc.embedFont(StandardFonts.Helvetica);
  const fontBold = await doc.embedFont(StandardFonts.HelveticaBold);
  const fontMono = await doc.embedFont(StandardFonts.Courier);

  const deepObsidian = rgb(0.051, 0.071, 0.063); // #0d1210
  const emerald = rgb(0.106, 0.451, 0.224); // #1b7339
  const slate = rgb(0.29, 0.318, 0.298);
  const hairline = rgb(0.84, 0.86, 0.85);
  const white = rgb(1, 1, 1);
  const softBg = rgb(0.965, 0.973, 0.969);

  // Header banner
  page.drawRectangle({ x: 0, y: 742, width: 595.28, height: 100, color: deepObsidian });
  page.drawRectangle({ x: 0, y: 738, width: 595.28, height: 4, color: emerald });

  page.drawText(toWinAnsiSafe("ALETHIA  |  CHORUS TECHNOLOGY LIMITED"), {
    x: 44,
    y: 806,
    size: 10,
    font: fontBold,
    color: rgb(0.373, 0.82, 0.541),
  });
  page.drawText(
    toWinAnsiSafe(
      input.result === "fit"
        ? "PSYCHOLOGICAL FITNESS-FOR-DUTY CERTIFICATE"
        : "CONDITIONAL FITNESS CERTIFICATE (MONITORING)"
    ),
    {
      x: 44,
      y: 778,
      size: 17,
      font: fontBold,
      color: white,
    }
  );
  page.drawText(toWinAnsiSafe(`Certificate No: ${input.certificateNumber}`), {
    x: 44,
    y: 756,
    size: 10,
    font: fontMono,
    color: rgb(0.75, 0.78, 0.76),
  });

  // Outcome Banner
  page.drawRectangle({
    x: 44,
    y: 678,
    width: 507.28,
    height: 44,
    color: softBg,
    borderColor: emerald,
    borderWidth: 1,
  });
  page.drawText(
    toWinAnsiSafe(
      input.result === "fit"
        ? "DETERMINATION: FIT FOR ACTIVE OPERATIONAL DUTY"
        : "DETERMINATION: FIT WITH CLINICAL MONITORING"
    ),
    {
      x: 58,
      y: 702,
      size: 12,
      font: fontBold,
      color: emerald,
    }
  );
  page.drawText(
    toWinAnsiSafe(
      `Issued: ${formatDateTimeWAT(input.signedAtIso)}   |   Valid Until: ${formatDateWAT(input.validUntilIso)}`
    ),
    {
      x: 58,
      y: 686,
      size: 9.5,
      font: fontRegular,
      color: slate,
    }
  );

  // Personnel & Agency details
  let y = 646;
  const drawSectionHeading = (title: string) => {
    page.drawText(toWinAnsiSafe(title), {
      x: 44,
      y,
      size: 10,
      font: fontBold,
      color: emerald,
    });
    y -= 6;
    page.drawLine({
      start: { x: 44, y },
      end: { x: 551.28, y },
      thickness: 0.75,
      color: hairline,
    });
    y -= 18;
  };

  const drawField = (label: string, value: string) => {
    page.drawText(toWinAnsiSafe(label), {
      x: 44,
      y,
      size: 9.5,
      font: fontBold,
      color: slate,
    });
    page.drawText(toWinAnsiSafe(value), {
      x: 205,
      y,
      size: 10,
      font: fontRegular,
      color: deepObsidian,
    });
    y -= 20;
  };

  drawSectionHeading("01  PERSONNEL & DEPLOYMENT RECORD");
  drawField("Full Name", input.officerName);
  drawField("Service Number", input.serviceNumber);
  drawField("Rank", input.rank);
  drawField("Command / Agency", input.agencyName);
  drawField(
    "Deployment Track",
    `${input.assignmentTrack === "field" ? "Field Operations" : "Desk / Administrative"} (Firearm Authorised: ${input.firearmAuthorized ? "Yes" : "No"})`
  );
  drawField("Assessment Type", input.assessmentType.replace(/_/g, " ").toUpperCase());
  drawField("CBT Assessment Centre", input.centerName);

  y -= 8;
  drawSectionHeading("02  HUMAN CLINICAL ATTESTATION");
  const clinicianTitle =
    input.clinicianType === "psychiatrist"
      ? "Consultant Psychiatrist"
      : "Clinical Psychologist";
  drawField("Reviewing Clinician", input.clinicianName);
  drawField("Clinical Credential", clinicianTitle);
  drawField(
    "Regulatory Registration",
    `${input.licensingBody}  |  ${input.licenseNumber}`
  );
  drawField("Attestation Time (WAT)", formatDateTimeWAT(input.signedAtIso));

  if (input.functionalLimitations && input.functionalLimitations.trim().length > 0) {
    y -= 4;
    page.drawText(toWinAnsiSafe("Functional Conditions / Monitoring Notes:"), {
      x: 44,
      y,
      size: 9.5,
      font: fontBold,
      color: slate,
    });
    y -= 14;
    for (const line of wrapTextLines(input.functionalLimitations, 86).slice(0, 4)) {
      page.drawText(line, {
        x: 44,
        y,
        size: 9.5,
        font: fontRegular,
        color: deepObsidian,
      });
      y -= 14;
    }
  }

  // Vector QR Code Box (bottom right)
  const baseUrl = input.publicAppUrl.replace(/\/+$/, "");
  const verifyUrl = `${baseUrl}/verify?code=${encodeURIComponent(input.certificateNumber)}`;
  const qr = QRCode.create(verifyUrl, { errorCorrectionLevel: "M" });
  const moduleCount = qr.modules.size;
  const qrSizePt = 112;
  const quiet = 2;
  const cell = qrSizePt / (moduleCount + quiet * 2);
  const qrX = 439;
  const qrY = 128;

  page.drawRectangle({
    x: qrX - 6,
    y: qrY - 6,
    width: qrSizePt + 12,
    height: qrSizePt + 12,
    color: white,
    borderColor: hairline,
    borderWidth: 1,
  });

  for (let row = 0; row < moduleCount; row++) {
    for (let col = 0; col < moduleCount; col++) {
      if (qr.modules.get(row, col)) {
        page.drawRectangle({
          x: qrX + (col + quiet) * cell,
          y: qrY + (moduleCount - 1 - row + quiet) * cell,
          width: cell + 0.1,
          height: cell + 0.1,
          color: deepObsidian,
        });
      }
    }
  }

  page.drawText(toWinAnsiSafe("PUBLIC VERIFICATION"), {
    x: 44,
    y: 224,
    size: 9.5,
    font: fontBold,
    color: emerald,
  });
  page.drawText(
    toWinAnsiSafe("Scan the QR code or verify online at:"),
    {
      x: 44,
      y: 206,
      size: 9,
      font: fontRegular,
      color: slate,
    }
  );
  page.drawText(toWinAnsiSafe(verifyUrl), {
    x: 44,
    y: 190,
    size: 8.5,
    font: fontMono,
    color: deepObsidian,
  });
  page.drawText(
    toWinAnsiSafe("Ed25519 Digital Signature (SHA-256 Canonical Payload):"),
    {
      x: 44,
      y: 162,
      size: 8.5,
      font: fontBold,
      color: slate,
    }
  );
  const sigLines = [
    toWinAnsiSafe(input.signatureB64.slice(0, 56)),
    toWinAnsiSafe(input.signatureB64.slice(56)),
  ].filter(Boolean);
  sigLines.forEach((line, idx) => {
    page.drawText(line, {
      x: 44,
      y: 148 - idx * 12,
      size: 8,
      font: fontMono,
      color: deepObsidian,
    });
  });

  // Footer NDPA notice
  page.drawLine({
    start: { x: 44, y: 92 },
    end: { x: 551.28, y: 92 },
    thickness: 0.75,
    color: hairline,
  });
  page.drawText(
    toWinAnsiSafe(
      "NDPA 2023 CONFIDENTIALITY: This certificate confirms human-attested fitness status only. Underlying psychometric items,"
    ),
    {
      x: 44,
      y: 74,
      size: 8,
      font: fontRegular,
      color: slate,
    }
  );
  page.drawText(
    toWinAnsiSafe(
      "voice samples, and session video remain strictly protected within clinical governance custody and are excluded from agency view."
    ),
    {
      x: 44,
      y: 62,
      size: 8,
      font: fontRegular,
      color: slate,
    }
  );

  return doc.save();
}
