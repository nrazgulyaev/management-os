import "server-only";

import { and, eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { contacts } from "@/lib/db/schema/contacts";
import { contractGroups } from "@/lib/db/schema/sales";
import { investors } from "@/lib/db/schema/investor-capital";
import { sendDevOsEmail } from "@/lib/development/server/email";
import { loadOrgWhatsAppCredentials } from "@/lib/whatsapp/org-credentials";
import { TwilioWhatsAppProvider } from "@/lib/whatsapp/providers/twilio";
import { normalisePhone } from "@/lib/whatsapp/providers/types";
import { maskEmail, maskPhone } from "./envelope-pure";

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

export type OtpChannel = "email" | "whatsapp";

export interface OtpChannelOption {
  channel: OtpChannel;
  /** Masked destination, safe to show to the signer. */
  hint: string;
}

/** The envelope fields a provider needs to work out which channels it can use. */
export interface EnvelopeChannelContext {
  organizationId: string;
  /** Buyer-contract envelopes; null for investor envelopes. */
  contractGroupId: string | null;
  /** Investor-commitment envelopes (migration 0230); null for buyer envelopes. */
  investorId?: string | null;
  signerEmail: string;
}

export interface EsignDeliveryTarget {
  organizationId: string;
  envelopeId: string;
  toEmail: string;
  toName: string;
}

export interface ESignProvider {
  readonly id: string;
  /** Channels the one-time code can be delivered on by this provider. */
  readonly otpChannels: readonly OtpChannel[];
  /** Channels actually usable for THIS envelope right now (config + recipient data). */
  availableOtpChannels(ctx: EnvelopeChannelContext): Promise<OtpChannelOption[]>;
  /** Called once at envelope creation; returns the provider's own reference. */
  prepare(input: { envelopeId: string; documentHash: string }): Promise<{ providerRef: string | null }>;
  sendSigningLink(
    target: EsignDeliveryTarget & { url: string; documentTitle: string; expiresAt: Date },
  ): Promise<DeliveryOutcome>;
  sendOtp(
    target: EsignDeliveryTarget & {
      code: string;
      expiresMinutes: number;
      documentTitle: string;
      channel: OtpChannel;
      contractGroupId: string | null;
      investorId?: string | null;
    },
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

/**
 * WhatsApp OTP target. Offered ONLY when (a) the org has its OWN active
 * per-org Twilio WhatsApp credentials saved (oauth_connections; the platform
 * env fallback is deliberately not used so one tenant's code is never sent
 * from another's number) and (b) the contract's contact — whose email equals
 * the signer's email, i.e. it is the same person — has a phone number.
 */
async function resolveWhatsAppTarget(
  ctx: EnvelopeChannelContext,
): Promise<{ phone: string; provider: TwilioWhatsAppProvider; fromNumber: string } | null> {
  const db = getDb();
  if (!db) return null;
  const creds = await loadOrgWhatsAppCredentials(ctx.organizationId);
  if (!creds) return null;
  const provider = new TwilioWhatsAppProvider(creds);
  if (!provider.isAvailable()) return null;
  let c: { email: string | null; whatsappPhone: string | null; phone: string | null } | undefined;
  if (ctx.investorId) {
    // Investor envelope: the investor record (inside THIS org) carries the contact data.
    [c] = await db
      .select({ email: investors.contactEmail, whatsappPhone: investors.whatsappPhone, phone: investors.contactPhone })
      .from(investors)
      .where(and(eq(investors.id, ctx.investorId), eq(investors.organizationId, ctx.organizationId)))
      .limit(1);
  } else if (ctx.contractGroupId) {
    [c] = await db
      .select({ email: contacts.email, whatsappPhone: contacts.whatsappPhone, phone: contacts.phone })
      .from(contractGroups)
      .innerJoin(contacts, eq(contacts.id, contractGroups.contactId))
      .where(and(eq(contractGroups.id, ctx.contractGroupId), eq(contractGroups.organizationId, ctx.organizationId)))
      .limit(1);
  }
  if (!c?.email || c.email.trim().toLowerCase() !== ctx.signerEmail.trim().toLowerCase()) return null;
  const raw = c.whatsappPhone ?? c.phone;
  if (!raw) return null;
  const phone = normalisePhone(raw);
  if (!/^\+\d{8,15}$/.test(phone)) return null;
  return { phone, provider, fromNumber: creds.fromNumber };
}

/** Email + (when the org has connected WhatsApp and we know the signer's number) WhatsApp. */
export const internalEsignProvider: ESignProvider = {
  id: "internal",
  otpChannels: ["email", "whatsapp"],
  async availableOtpChannels(ctx) {
    const out: OtpChannelOption[] = [{ channel: "email", hint: maskEmail(ctx.signerEmail) }];
    const wa = await resolveWhatsAppTarget(ctx).catch(() => null);
    if (wa) out.push({ channel: "whatsapp", hint: maskPhone(wa.phone) });
    return out;
  },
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
    if (t.channel === "whatsapp") {
      const wa = await resolveWhatsAppTarget({
        organizationId: t.organizationId,
        contractGroupId: t.contractGroupId,
        investorId: t.investorId ?? null,
        signerEmail: t.toEmail,
      }).catch(() => null);
      if (!wa) return { status: "failed", reason: "WhatsApp is not available for this signer." };
      const body =
        `Your one-time signing code is ${t.code}. It expires in ${t.expiresMinutes} minutes ` +
        `and works only for: ${t.documentTitle}. Never share it with anyone.`;
      try {
        // Goes straight to the org's Twilio account: no local message log is
        // written, so the code is never persisted by us (Twilio keeps its own copy).
        const r = await wa.provider.sendMessage({ fromPhone: wa.fromNumber, toPhone: wa.phone, body });
        if (r.status === "failed") {
          return { status: "failed", reason: (r.errorReason ?? "WhatsApp send failed").split(t.code).join("[code]") };
        }
        return { status: "sent" };
      } catch (err) {
        const m = err instanceof Error ? err.message : "WhatsApp send failed";
        return { status: "failed", reason: m.split(t.code).join("[code]") };
      }
    }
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
