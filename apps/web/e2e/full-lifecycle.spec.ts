import fs from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import * as OTPAuth from "otpauth";

const ADMIN_EMAIL = "admin@alethia.ng";
const ADMIN_PASS = "DevAdmin#2026!";
const ADMIN_MFA_SECRET = "LNSIJXGE7D4ALT4XWRTNW2TPT3QMRGEV";

const AGENCY_EMAIL = "agency.lagos@alethia.ng";
const AGENCY_PASS = "DevAgency#2026!";

const PROCTOR_EMAIL = "proctor.ikeja@alethia.ng";
const PROCTOR_PASS = "DevProctor#2026!";

const PSYCHIATRIST_EMAIL = "psychiatrist@alethia.ng";
const PSYCHIATRIST_PASS = "DevPsych#2026!";
const PSYCHIATRIST_MFA_SECRET = "JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP";

const TEST_OFFICER = {
  fullName: "Sgt. Yakubu Danladi",
  serviceNumber: "NPF/2025/99102",
  rank: "Sergeant",
};

// Answers designed to trigger:
// - Q10 = "No" (critical firearms flag -> URGENT tier)
// - Q9 = "Yes" + Q3 = "Yes" (high flag + contradictory pair [3, 9])
// - Q18 typed written reflection
const QUESTION_ANSWERS: ReadonlyArray<string> = [
  "Yes", // Q1 (pos)
  "No", // Q2 (neg)
  "Yes", // Q3 (pos - paired with Q9)
  "Yes", // Q4 (pos)
  "Yes", // Q5 (pos)
  "No", // Q6 (neg)
  "Yes", // Q7 (pos)
  "Yes", // Q8 (pos)
  "Yes", // Q9 (neg - FLAG + contradicts Q3)
  "No", // Q10 (pos, critical - CRITICAL FLAG -> URGENT)
  "No", // Q11 (neg)
  "Yes", // Q12 (pos)
  "No", // Q13 (neg)
  "Yes", // Q14 (pos)
  "No", // Q15 (neg)
  "Yes", // Q16 (pos)
  "Yes", // Q17 (pos)
  "I rest quietly at home with family, read, and take time to unwind after shifts.", // Q18 (text)
  "Yes", // Q19 (pos)
  "Yes", // Q20 (pos)
];

function generateTotp(secretBase32: string, email: string): string {
  const totp = new OTPAuth.TOTP({
    issuer: "Alethia",
    label: email,
    algorithm: "SHA1",
    digits: 6,
    period: 30,
    secret: OTPAuth.Secret.fromBase32(secretBase32),
  });
  return totp.generate();
}

function formatWatDate(input: Date): string {
  const months = [
    "Jan",
    "Feb",
    "Mar",
    "Apr",
    "May",
    "Jun",
    "Jul",
    "Aug",
    "Sep",
    "Oct",
    "Nov",
    "Dec",
  ] as const;
  const shifted = new Date(input.getTime() + 60 * 60 * 1000);
  const month = months[shifted.getUTCMonth()] ?? "Jan";
  return `${shifted.getUTCDate()} ${month} ${shifted.getUTCFullYear()}`;
}

function todayWatKey(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Lagos",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

async function signInStaff(
  page: Page,
  params: { email: string; password: string; mfaSecret?: string }
): Promise<void> {
  await page.goto("/auth");
  await expect(page.getByRole("heading", { name: "Staff sign in" })).toBeVisible();
  await page.getByLabel("Work email").fill(params.email);
  await page.locator("#pw").fill(params.password);
  await page.getByRole("button", { name: "Sign in" }).click();

  if (params.mfaSecret) {
    await expect(
      page.getByRole("heading", { name: "Enter your 6-digit code" })
    ).toBeVisible();
    const code = generateTotp(params.mfaSecret, params.email);
    await page.getByLabel("Authenticator code").fill(code);
    await page.getByRole("button", { name: "Verify and continue" }).click();
  }
}

async function signOutStaff(page: Page): Promise<void> {
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/auth$/);
}

async function verifyPdfDownload(
  triggerDownload: () => Promise<void>,
  page: Page
): Promise<void> {
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    triggerDownload(),
  ]);
  const downloadedPath = await download.path();
  expect(downloadedPath).toBeTruthy();
  const bytes = fs.readFileSync(downloadedPath!);
  expect(bytes.byteLength).toBeGreaterThan(500);
  expect(bytes.subarray(0, 5).toString("ascii")).toBe("%PDF-");
}

test.describe("Alethia Full Offline Lifecycle", () => {
  test("Landing page loads offline assets cleanly with zero console or CDN errors", async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    const failedRequests: string[] = [];
    const badResponses: string[] = [];
    const externalRequests: string[] = [];

    page.on("console", (msg) => {
      if (msg.type() === "error") {
        consoleErrors.push(msg.text());
      }
    });
    page.on("pageerror", (err) => {
      pageErrors.push(err.message);
    });
    page.on("request", (req) => {
      const url = req.url();
      if (
        !url.startsWith("http://127.0.0.1:4173/") &&
        !url.startsWith("data:")
      ) {
        externalRequests.push(url);
      }
    });
    page.on("requestfailed", (req) => {
      failedRequests.push(`${req.url()} (${req.failure()?.errorText ?? "failed"})`);
    });
    page.on("response", (res) => {
      if (res.status() >= 400) {
        badResponses.push(`${res.status()} ${res.url()}`);
      }
    });

    await page.goto("http://127.0.0.1:4173/");
    await expect(
      page.getByRole("heading", { name: /Certify the mind/ })
    ).toBeVisible();

    const logoResults = await page.locator('img[src*="ALETHIA.png"]').evaluateAll(
      (imgs) =>
        imgs.map((el) => {
          const img = el as HTMLImageElement;
          return {
            complete: img.complete,
            naturalWidth: img.naturalWidth,
          };
        })
    );
    expect(logoResults.length).toBeGreaterThanOrEqual(2);
    for (const logo of logoResults) {
      expect(logo.complete).toBe(true);
      expect(logo.naturalWidth).toBeGreaterThan(0);
    }

    // Verify self-hosted fonts loaded with zero Google Fonts/CDN network requests
    await page.evaluate(async () => {
      await document.fonts.ready;
    });
    expect(externalRequests).toEqual([]);
    expect(failedRequests).toEqual([]);
    expect(badResponses).toEqual([]);
    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);

    // Verify anchor navigation and FAQ <details> expansion
    await page.getByRole("link", { name: "How it works" }).click();
    await expect(page.locator("#how")).toBeVisible();

    const firstFaq = page.locator("details.faq-item").first();
    await expect(firstFaq).not.toHaveAttribute("open", "");
    await firstFaq.locator("summary").click();
    await expect(firstFaq).toHaveAttribute("open", "");

    // Verify link to certificate verification portal works
    const verifyHref = await page
      .getByRole("navigation", { name: "Main" })
      .getByRole("link", { name: "Verify a certificate" })
      .getAttribute("href");
    expect(verifyHref).toBe("http://localhost:5173/verify");

    const authHref = await page
      .getByRole("link", { name: "Sign in", exact: true })
      .getAttribute("href");
    expect(authHref).toBe("http://localhost:5173/auth");

    await page
      .getByRole("navigation", { name: "Main" })
      .getByRole("link", { name: "Verify a certificate" })
      .click();
    await expect(page).toHaveURL("http://localhost:5173/verify");
    await expect(page.getByLabel("Certificate number")).toBeVisible();
  });

  test("End-to-end Admin -> Agency -> Proctor -> Kiosk -> Clinician -> Agency PDF -> Public Verify", async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    const externalRequests: string[] = [];
    page.on("pageerror", (err) => {
      pageErrors.push(err.message);
    });
    page.on("request", (req) => {
      const url = req.url();
      if (
        !url.startsWith("http://127.0.0.1:5173/") &&
        !url.startsWith("http://localhost:5173/") &&
        !url.startsWith("blob:") &&
        !url.startsWith("data:")
      ) {
        externalRequests.push(url);
      }
    });

    // -----------------------------------------------------------------------
    // 1. Admin Portal: Login + TOTP MFA, invite clinician, verify audit hash chain
    // -----------------------------------------------------------------------
    await signInStaff(page, {
      email: ADMIN_EMAIL,
      password: ADMIN_PASS,
      mfaSecret: ADMIN_MFA_SECRET,
    });
    await expect(page).toHaveURL(/\/admin$/);
    await expect(page.getByRole("heading", { name: "Accounts" })).toBeVisible();

    const inviteAside = page.getByLabel("Add to Alethia");
    await inviteAside.getByRole("radio", { name: "Clinician" }).click();
    await inviteAside.getByLabel("Full name").fill("Dr. Adaora Okafor");
    await inviteAside
      .getByLabel("Work email")
      .fill("adaora.okafor@alethia.ng");
    await inviteAside.getByLabel("Profession").selectOption("psychiatrist");
    await inviteAside.getByLabel(/Licence no\./).fill("MDCN/R/98123");
    await inviteAside
      .getByLabel(/I checked this licence against the official register/)
      .check();
    await inviteAside.getByRole("button", { name: "Send invite" }).click();

    await expect(inviteAside.getByRole("status")).toContainText("Invite sent.");
    await expect(inviteAside.getByRole("status")).toContainText(
      "/invite?token="
    );

    await page.getByRole("button", { name: "Audit log" }).click();
    await expect(page.getByRole("heading", { name: "Audit log" })).toBeVisible();
    await expect(page.locator("tbody tr").first()).toBeVisible();

    const auditVerifyPromise = page.waitForResponse(
      (res) =>
        res.url().includes("/api/admin/audit/verify") &&
        res.request().method() === "GET"
    );
    await page.getByRole("button", { name: "Verify hash chain" }).click();
    const auditVerifyRes = await auditVerifyPromise;
    expect(auditVerifyRes.status()).toBe(200);
    const auditVerifyBody = (await auditVerifyRes.json()) as {
      valid: boolean;
      checkedCount: number;
    };
    expect(auditVerifyBody.valid).toBe(true);
    expect(auditVerifyBody.checkedCount).toBeGreaterThan(0);
    await expect(page.getByText("Hash chain intact.")).toBeVisible();

    await signOutStaff(page);

    // -----------------------------------------------------------------------
    // 2. Agency Portal: Login, CSV import modal, add officer, book slot
    // -----------------------------------------------------------------------
    await signInStaff(page, { email: AGENCY_EMAIL, password: AGENCY_PASS });
    await expect(page).toHaveURL(/\/agency$/);
    await expect(page.getByRole("heading", { name: "Personnel" })).toBeVisible();

    // Test CSV import modal
    await page.getByRole("button", { name: "Import CSV" }).click();
    const csvDialog = page.getByRole("dialog", {
      name: "Import officers from CSV",
    });
    await csvDialog.getByRole("button", { name: "Load sample template" }).click();
    await csvDialog.getByRole("button", { name: "Import CSV" }).click();
    await expect(csvDialog.getByRole("status")).toContainText(
      "Import complete: 2 added"
    );
    await csvDialog.getByRole("button", { name: "Done" }).click();

    // Add primary lifecycle officer
    await page.getByRole("button", { name: "Add officer" }).click();
    const addDialog = page.getByRole("dialog", { name: "Add officer" });
    await addDialog.getByLabel("Full name").fill(TEST_OFFICER.fullName);
    await addDialog.getByLabel("Service no.").fill(TEST_OFFICER.serviceNumber);
    await addDialog.getByLabel("Rank").fill(TEST_OFFICER.rank);
    await addDialog.getByRole("button", { name: "Add officer" }).click();
    await expect(
      page.getByText(`Added ${TEST_OFFICER.fullName} to personnel roster.`)
    ).toBeVisible();

    // Book assessment checking slot availability
    await page.getByRole("button", { name: "Book assessment" }).click();
    const bookDialog = page.getByRole("dialog", { name: "Book an assessment" });
    await bookDialog
      .locator("#book-officer-input")
      .fill(TEST_OFFICER.serviceNumber);
    await bookDialog
      .getByRole("option", { name: new RegExp(TEST_OFFICER.fullName) })
      .click();
    await bookDialog.locator("#book-center-input").fill("Ikeja");
    await bookDialog.getByRole("option", { name: /Ikeja CBT Centre/ }).click();

    await bookDialog.getByLabel("Date").fill(todayWatKey());
    const timeSelect = bookDialog.getByLabel("Time (WAT)");
    await expect(timeSelect).toBeEnabled();
    await expect(timeSelect.locator("option").first()).toContainText(
      /seats? free/
    );
    const availableSlotValues = await timeSelect
      .locator("option:not([disabled])")
      .evaluateAll((opts) =>
        opts
          .map((opt) => (opt as HTMLOptionElement).value)
          .filter((val) => val.length > 0)
      );
    expect(availableSlotValues.length).toBeGreaterThan(0);
    await timeSelect.selectOption(
      availableSlotValues[availableSlotValues.length - 1]!
    );

    await bookDialog.getByRole("button", { name: "Book", exact: true }).click();
    await expect(
      page.getByText(
        new RegExp(`Booked: ${TEST_OFFICER.fullName} · Ikeja CBT Centre`)
      )
    ).toBeVisible();

    const bookedOfficerRow = page.locator("tbody tr", {
      hasText: TEST_OFFICER.serviceNumber,
    });
    await expect(bookedOfficerRow).toContainText("Booked");

    await signOutStaff(page);

    // -----------------------------------------------------------------------
    // 3. Invigilator Portal: Check in officer (get PIN) + register station WS-09
    // -----------------------------------------------------------------------
    await signInStaff(page, { email: PROCTOR_EMAIL, password: PROCTOR_PASS });
    await expect(page).toHaveURL(/\/proctor$/);
    await expect(page.getByText("Ikeja CBT Centre")).toBeVisible();

    const proctorRowBtn = page.getByRole("button", {
      name: new RegExp(TEST_OFFICER.fullName),
    });
    await expect(proctorRowBtn).toBeVisible();
    await proctorRowBtn.click();

    await page.getByRole("button", { name: "ID checked — check in" }).click();
    const pinEl = page.locator('p[aria-label^="PIN "]');
    await expect(pinEl).toBeVisible();
    const pinAria = await pinEl.getAttribute("aria-label");
    const issuedPin = (pinAria ?? "").replace(/\D/g, "");
    expect(issuedPin).toMatch(/^\d{6}$/);

    await page.getByRole("button", { name: "Handed over" }).click();

    // Register workstation WS-09 & confirm server-side proctor session revocation
    await page.locator("details summary", { hasText: "Manage stations" }).click();
    await page
      .getByRole("button", { name: "Set up this PC as a station…" })
      .click();
    const regDialog = page.getByRole("dialog", {
      name: "Set up this PC as a station",
    });
    await regDialog.getByLabel("Station label").fill("WS-09");
    await regDialog
      .getByRole("button", { name: "Sign out & lock station" })
      .click();

    await expect(page).toHaveURL(/\/officer-station$/);
    await expect(page.getByRole("heading", { name: "Welcome." })).toBeVisible();
    await expect(page.getByText("WS-09 · Ikeja CBT Centre")).toBeVisible();

    const authMeStatus = await page.evaluate(async () => {
      const res = await fetch("/api/auth/me", { credentials: "include" });
      return res.status;
    });
    expect(authMeStatus).toBe(401);

    // -----------------------------------------------------------------------
    // 4. Officer Kiosk (/officer-station): PIN -> Consent -> Media -> Photo -> 20Q -> 3 Voice -> Submit -> Done
    // -----------------------------------------------------------------------
    await page.getByLabel(/Check-in PIN/).fill(issuedPin);
    await page.getByRole("button", { name: "Continue" }).click();

    // Consent step
    await expect(
      page.getByRole("heading", { name: "Before you start" })
    ).toBeVisible();
    await page.getByRole("button", { name: "I understand — continue" }).click();

    // Media check step
    await expect(
      page.getByRole("heading", {
        name: "This station needs your camera and microphone",
      })
    ).toBeVisible();
    await page
      .getByRole("button", { name: "Allow camera and microphone" })
      .click();
    await expect(
      page.getByRole("heading", { name: "Quick check" })
    ).toBeVisible();
    await expect(page.getByText("We can see you clearly.")).toBeVisible();
    await page.waitForFunction(() => {
      const video = document.querySelector("video");
      return Boolean(video && video.srcObject && video.readyState >= 2);
    });
    await page.getByRole("button", { name: "Play test sound" }).click();
    await page.getByRole("button", { name: "Yes", exact: true }).click();
    await page
      .getByRole("button", { name: "Everything works — continue" })
      .click();

    // Identity step: capture -> retake -> recapture -> confirm
    await expect(
      page.getByRole("heading", { name: "Is this you?" })
    ).toBeVisible();
    await expect(page.getByText(TEST_OFFICER.fullName)).toBeVisible();

    await page.waitForFunction(() => {
      const video = document.querySelector("video");
      return Boolean(video && video.videoWidth > 0);
    });
    await page.getByRole("button", { name: "Take photo" }).click();
    await expect(
      page.getByAltText("Your captured check-in photograph")
    ).toBeVisible();

    await page.getByRole("button", { name: "Retake" }).click();
    await page.waitForFunction(() => {
      const video = document.querySelector("video");
      return Boolean(video && video.videoWidth > 0);
    });
    await page.getByRole("button", { name: "Take photo" }).click();
    await expect(page.getByRole("button", { name: "Yes, it's me" })).toBeVisible();
    await page.getByRole("button", { name: "Yes, it's me" }).click();

    // 20 Questions (19 choice + 1 typed Q18)
    for (let idx = 0; idx < QUESTION_ANSWERS.length; idx++) {
      await expect(
        page.getByText(`Question ${idx + 1} of 20`)
      ).toBeVisible();

      // Advance clock slightly at Q11 and Q18 so session video chapters have distinct seekable offsets
      if (idx === 10 || idx === 17) {
        await page.waitForTimeout(1100);
      }

      const answer = QUESTION_ANSWERS[idx]!;
      if (idx === 17) {
        await page.locator("textarea").fill(answer);
      } else {
        await page.getByRole("radio", { name: answer, exact: true }).click();
      }
      await page.getByRole("button", { name: "Next" }).click();
    }

    // 3 Voice recordings
    for (let v = 1; v <= 3; v++) {
      await expect(page.getByText(`Spoken answer ${v} of 3`)).toBeVisible();
      await page.getByRole("button", { name: "Start recording" }).click();
      await expect(page.getByText(/Recording ·/)).toBeVisible();
      await page.waitForTimeout(1200);
      await page.getByRole("button", { name: "Stop recording" }).click();
      await expect(page.getByText(/Recorded ·/)).toBeVisible();

      // Verify audio playback control works before saving
      await page.getByRole("button", { name: "Play back" }).click();
      await expect(
        page.getByRole("button", { name: "Pause playback" })
      ).toBeVisible();
      await page.getByRole("button", { name: "Pause playback" }).click();

      await page.getByRole("button", { name: "Save and continue" }).click();
    }

    // Done screen
    await expect(
      page.getByRole("heading", { name: "Thank you. You're done." })
    ).toBeVisible({ timeout: 30_000 });
    await expect(
      page.getByText("20 of 20 questions · 3 of 3 spoken answers")
    ).toBeVisible();
    await page.getByRole("button", { name: "Finish" }).click();
    await expect(page.getByRole("heading", { name: "Welcome." })).toBeVisible();

    // -----------------------------------------------------------------------
    // 5. Clinician Portal (/clinical): Urgent first, inspect media, sign Fit, download PDF
    // -----------------------------------------------------------------------
    await signInStaff(page, {
      email: PSYCHIATRIST_EMAIL,
      password: PSYCHIATRIST_PASS,
      mfaSecret: PSYCHIATRIST_MFA_SECRET,
    });
    await expect(page).toHaveURL(/\/clinical$/);
    await expect(
      page.getByRole("heading", { name: "Cases to review" })
    ).toBeVisible();

    // Confirm URGENT case is sorted first in the queue
    await expect(page.locator("tbody tr").first()).toContainText("Urgent");

    // Open newly submitted URGENT officer dossier
    const officerQueueRow = page.locator("tbody tr", {
      hasText: TEST_OFFICER.serviceNumber,
    });
    await expect(officerQueueRow).toContainText("Urgent");
    await officerQueueRow.getByRole("link", { name: "Review" }).click();

    await expect(
      page.getByRole("heading", { name: TEST_OFFICER.fullName })
    ).toBeVisible();

    // Verify check-in photo renders cleanly
    const checkInPhoto = page.getByAltText(
      `Check-in photo of ${TEST_OFFICER.fullName}`
    );
    await expect(checkInPhoto).toBeVisible();
    const photoLoaded = await checkInPhoto.evaluate((el) => {
      const img = el as HTMLImageElement;
      return img.complete && img.naturalWidth > 0;
    });
    expect(photoLoaded).toBe(true);

    // Verify attention banner, contradictory pairs, and flagged answers
    await expect(
      page.getByRole("heading", { name: "Needs your attention" })
    ).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Answers that contradict each other" })
    ).toBeVisible();
    await expect(
      page.getByRole("heading", { name: /Flagged answers · 2/ })
    ).toBeVisible();

    // Verify session video <video> element + chapter jump button seeks video
    const videoSection = page.locator('section[aria-label="Session video"]');
    const sessionVideo = videoSection.locator("video");
    await expect(sessionVideo).toBeVisible();
    await page.waitForFunction(() => {
      const v = document.querySelector(
        'section[aria-label="Session video"] video'
      ) as HTMLVideoElement | null;
      return Boolean(v && v.readyState >= 1);
    });

    const chapterButtons = videoSection.locator(
      'div[aria-label="Jump to"] button'
    );
    const chapterCount = await chapterButtons.count();
    expect(chapterCount).toBeGreaterThanOrEqual(2);
    const targetChapter = chapterButtons.last();
    await targetChapter.click();
    await page.waitForFunction(() => {
      const v = document.querySelector(
        'section[aria-label="Session video"] video'
      ) as HTMLVideoElement | null;
      return Boolean(v && v.currentTime > 0 && !v.error);
    });
    await expect(
      videoSection.getByText("Video stream could not be loaded.")
    ).toHaveCount(0);

    // Verify VoicePlayer plays audio cleanly
    await page.getByRole("button", { name: "Play recording 1/3" }).click();
    await expect(
      page.getByRole("button", { name: "Pause recording 1/3" })
    ).toBeVisible();
    await expect(
      page.getByText("Unable to load this voice recording.")
    ).toHaveCount(0);
    await page.getByRole("button", { name: "Pause recording 1/3" }).click();

    // Sign "Fit for duty" with override justification + clinical notes + attestation
    await page.getByRole("radio", { name: /Fit for duty/ }).click();
    await page
      .getByLabel(/Override justification/)
      .fill(
        "Direct clinical review of audio, video, and written reflection confirmed full operational readiness."
      );
    await page
      .getByLabel(/Clinical notes/)
      .fill(
        "Completed comprehensive dossier inspection including all 20 responses, 3 spoken samples, and session video."
      );
    await page.getByLabel(/I reviewed this case personally/).check();
    await page.getByRole("button", { name: "Sign: Fit for duty" }).click();

    const signModal = page.getByRole("dialog", { name: "Sign: Fit for duty" });
    const signResponsePromise = page.waitForResponse(
      (res) =>
        res.url().includes("/api/clinical/cases/") &&
        res.url().endsWith("/sign") &&
        res.request().method() === "POST"
    );
    await signModal
      .getByRole("button", { name: "Sign Fit for duty" })
      .click();
    const signRes = await signResponsePromise;
    expect(signRes.status()).toBe(200);
    const signJson = (await signRes.json()) as { certificateNumber: string };
    const certNumber = signJson.certificateNumber;
    expect(certNumber).toMatch(/^ALT-\d{4}-[0-9A-F]{16}$/);

    await expect(page.getByText("Signed and sent.")).toBeVisible();
    await verifyPdfDownload(
      () => page.getByRole("link", { name: "Download PDF" }).click(),
      page
    );

    await signOutStaff(page);

    // -----------------------------------------------------------------------
    // 6. Agency PDF Download & Public Certificate Verification (/verify)
    // -----------------------------------------------------------------------
    await signInStaff(page, { email: AGENCY_EMAIL, password: AGENCY_PASS });
    await expect(page).toHaveURL(/\/agency$/);

    const signedOfficerRow = page.locator("tbody tr", {
      hasText: TEST_OFFICER.serviceNumber,
    });
    await expect(signedOfficerRow).toContainText("Fit for duty");
    await verifyPdfDownload(
      () => signedOfficerRow.getByRole("link", { name: "Certificate" }).click(),
      page
    );

    await signOutStaff(page);

    // Public /verify states: Valid (new cert), Expired, Revoked, Not found
    const now = new Date();
    const expectedIssuedWat = formatWatDate(now);
    const expectedValidUntilWat = formatWatDate(
      new Date(now.getTime() + 365 * 24 * 60 * 60 * 1000)
    );

    await page.goto(`/verify?code=${encodeURIComponent(certNumber)}`);
    const resultSection = page.locator('section[aria-label="Result"]');
    await expect(resultSection).toContainText("Valid");
    await expect(resultSection).toContainText("Fit for duty");
    await expect(resultSection).toContainText(TEST_OFFICER.fullName);
    await expect(resultSection).toContainText(expectedIssuedWat);
    await expect(resultSection).toContainText(expectedValidUntilWat);

    await page.goto("/verify?code=ALT-2025-7B19D4E03A8C5521");
    await expect(resultSection).toContainText("Expired");
    await expect(resultSection).toContainText("Renewal was due — not current");

    await page.goto("/verify?code=ALT-2026-5E92A1F0C47B8834");
    await expect(resultSection).toContainText("No longer active");
    await expect(resultSection).toContainText(
      "Withdrawn or replaced by a newer decision"
    );

    await page.goto("/verify?code=ALT-2026-00000000");
    await expect(resultSection).toContainText("No certificate with that number");

    expect(externalRequests).toEqual([]);
    expect(pageErrors).toEqual([]);
  });
});
