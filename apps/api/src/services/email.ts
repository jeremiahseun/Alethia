import { ClinicalPiiScrubber } from "@alethia/shared";
import type { Bindings } from "../env";

export interface InviteEmailPayload {
  toEmail: string;
  recipientName: string;
  roleLabel: string;
  inviteUrl: string;
  expiresAtWAT: string;
}

export interface PasswordResetEmailPayload {
  toEmail: string;
  recipientName: string;
  resetUrl: string;
  expiresAtWAT: string;
}

export interface IEmailService {
  sendInviteEmail(payload: InviteEmailPayload): Promise<void>;
  sendPasswordResetEmail(payload: PasswordResetEmailPayload): Promise<void>;
}

export class DevConsoleEmailAdapter implements IEmailService {
  async sendInviteEmail(payload: InviteEmailPayload): Promise<void> {
    console.log(
      JSON.stringify({
        type: "email.dev_preview",
        template: "invite",
        recipient: ClinicalPiiScrubber.scrubString(payload.toEmail),
        roleLabel: payload.roleLabel,
        expiresAtWAT: payload.expiresAtWAT,
      })
    );
  }

  async sendPasswordResetEmail(payload: PasswordResetEmailPayload): Promise<void> {
    console.log(
      JSON.stringify({
        type: "email.dev_preview",
        template: "password_reset",
        recipient: ClinicalPiiScrubber.scrubString(payload.toEmail),
        expiresAtWAT: payload.expiresAtWAT,
      })
    );
  }
}

export class HttpEmailAdapter implements IEmailService {
  private readonly apiKey: string;
  private readonly fromAddress: string;

  constructor(apiKey: string, fromAddress: string) {
    this.apiKey = apiKey;
    this.fromAddress = fromAddress;
  }

  private async postEmail(
    to: string,
    subject: string,
    text: string
  ): Promise<void> {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: this.fromAddress,
        to: [to],
        subject,
        text,
      }),
    });

    if (!res.ok) {
      console.error(
        JSON.stringify({
          type: "email.delivery_failed",
          status: res.status,
        })
      );
    }
  }

  async sendInviteEmail(payload: InviteEmailPayload): Promise<void> {
    await this.postEmail(
      payload.toEmail,
      "Alethia Account Invitation — Activate Access",
      [
        `Hello ${payload.recipientName},`,
        "",
        `You have been invited to Alethia as ${payload.roleLabel}.`,
        `Activate your account using this link (expires ${payload.expiresAtWAT}):`,
        payload.inviteUrl,
        "",
        "If you did not expect this invitation, please disregard this message.",
      ].join("\n")
    );
  }

  async sendPasswordResetEmail(payload: PasswordResetEmailPayload): Promise<void> {
    await this.postEmail(
      payload.toEmail,
      "Alethia Password Reset Request",
      [
        `Hello ${payload.recipientName},`,
        "",
        `Use the link below to reset your password (expires ${payload.expiresAtWAT}):`,
        payload.resetUrl,
        "",
        "If you did not request a password reset, no action is needed.",
      ].join("\n")
    );
  }
}

export function createEmailService(
  env: Pick<Bindings, "ENVIRONMENT" | "EMAIL_API_KEY" | "EMAIL_FROM">
): IEmailService {
  const apiKey = env.EMAIL_API_KEY?.trim();
  if (apiKey && apiKey.length > 0 && env.ENVIRONMENT !== "development") {
    return new HttpEmailAdapter(
      apiKey,
      env.EMAIL_FROM?.trim() || "Alethia Governance <noreply@alethia.ng>"
    );
  }
  return new DevConsoleEmailAdapter();
}
