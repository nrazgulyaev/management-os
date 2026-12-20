import "server-only";

import { sendDevOsEmail } from "@/lib/development/server/email";
import { maskEmail } from "./envelope-pure";

/**
 * Buyer-contract e-sign provider seam (migration 0224).
 *
 * Only the `internal` implementation exists: the signing link and the one-time
 * code are delivered by our own email helper (dry-run unless Resend is
 * configured) and the signature is a typed name + consent with audit evidence.
 * NO external e-sign provider is called. To plug in a real one (e.g. Privy.id)
 * implement this interface, give it a new `id`, and select it in
 * {@link getBuyerEsignProvider}; `esign_envelopes.provider` / `provider_ref`
 * are already persisted.
 */

export type DeliveryOutcome =
  | { status: "sent" }
  | { status: "dry_run" }
  | { status: "failed"; reason: string };

export interface EsignDeliveryTarget {
  organizationId: string;
  envelopeId: string;
  toEmail: string;
  toName: string;
}

export interface ESignProvider {
  readonly id: string;
  /** Channels the one-time code can be delivered on by this provider. */
  readonly otpChannels: readonly string[];
  /** Called once at envelope creation; returns the provider's own reference. */
  prepare(input: { envelopeId: string; documentHash: string }): Promise<{ providerRef: string | null }>;
  sendSigningLink(
    target: EsignDeliveryTarget & { url: string; documentTitle: string; expiresAt: Date },
  ): Promise<DeliveryOutcome>;
  sendOtp(
    target: EsignDeliveryTarget & { code: string; expiresMinutes: number; documentTitle: string },
  ): Promise<DeliveryOutcome>;
}

function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

async function deliver(
  target: EsignDeliveryTarget,
  templateName: string,
  subject: string,
  text: string,
  html: string,
  logText: string,
): Promise<DeliveryOutcome> {
  try {
    const r = await sendDevOsEmail({
      to: target.toEmail,
      toName: target.toName,
      subject,
      bodyText: text,
      logBodyText: logText,
      bodyHtml: html,
      metadata: {
        triggerEntityType: "esign_envelope",
        triggerEntityId: target.envelopeId,
        templateName,
        organizationId: target.organizationId,
      },
    });
    if (r.status === "sent") return { status: "sent" };
    if (r.status === "dry_run") return { status: "dry_run" };
    return { status: "failed", reason: r.errorReason };
  } catch (err) {
    return { status: "failed", reason: err instanceof Error ? err.message : "email_error" };
  }
}

/** Email-only provider. WhatsApp OTP is NOT offered (no org-agnostic OTP send path exists). */
export const internalEsignProvider: ESignProvider = {
  id: "internal",
  otpChannels: ["email"],
  async prepare() {
    return { providerRef: null };
  },
  async sendSigningLink(t) {
    const text =
      `Hello ${t.toName},\n\nYou have been asked to review and sign: ${t.documentTitle}.\n\n` +
      `Open this private link: ${t.url}\n\n` +
      `The link expires on ${t.expiresAt.toUTCString()}. You will be sent a one-time code to ${maskEmail(t.toEmail)} ` +
      `before you can sign. If you did not expect this message, ignore it.`;
    const html =
      `<p>Hello ${esc(t.toName)},</p><p>You have been asked to review and sign: <b>${esc(t.documentTitle)}</b>.</p>` +
      `<p><a href="${esc(t.url)}">Review and sign</a></p>` +
      `<p>The link expires on ${esc(t.expiresAt.toUTCString())}. You will be sent a one-time code before you can sign. ` +
      `If you did not expect this message, ignore it.</p>`;
    // The link is a bearer token: never persist it in the delivery log.
    const logText = text.replace(t.url, "[signing link redacted]");
    return deliver(t, "esign_link", `Please review and sign: ${t.documentTitle}`, text, html, logText);
  },
  async sendOtp(t) {
    const text =
      `Your one-time signing code is ${t.code}. It expires in ${t.expiresMinutes} minutes ` +
      `and works only for: ${t.documentTitle}. Never share it with anyone.`;
    const html =
      `<p>Your one-time signing code is <b style="font-size:20px;letter-spacing:3px">${esc(t.code)}</b>.</p>` +
      `<p>It expires in ${t.expiresMinutes} minutes and works only for: ${esc(t.documentTitle)}. Never share it with anyone.</p>`;
    // Never persist the OTP plaintext in the delivery log.
    const logText = text.replace(t.code, "[code redacted]");
    return deliver(t, "esign_otp", "Your one-time signing code", text, html, logText);
  },
};

export function getBuyerEsignProvider(): ESignProvider {
  return internalEsignProvider;
}
