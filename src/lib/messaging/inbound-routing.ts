/**
 * PROD-7 — pure inbound-webhook routing helpers (no DB, no secrets storage):
 * which secret each provider verifies with, how to parse the body, and how
 * to pick the tenant when several connections verify the same request.
 */
import type { MessagingCredentials } from "./types";

export interface OrgMessagingConnection {
  organizationId: string;
  connectionId: string;
  credentials: MessagingCredentials;
}

// Routing ids — disambiguate when several orgs share a verifying secret
// (e.g. one Meta app serving many tenants' numbers/pages).

function digitsOnly(s: string): string {
  return s.replace(/[^0-9]/g, "");
}

/** The id inside an inbound payload that names the receiving account. */
export function credentialRoutingId(creds: MessagingCredentials): string | null {
  switch (creds.channel) {
    case "whatsapp":
      return creds.provider === "meta_cloud" ? creds.phoneNumberId : digitsOnly(creds.fromNumber);
    case "instagram":
      return creds.instagramBusinessAccountId;
    case "facebook_messenger":
      return creds.facebookPageId;
    case "sms":
      return digitsOnly(creds.fromNumber);
    default:
      return null;
  }
}

/** Receiving-account ids present in an inbound payload (Meta entry ids, Twilio `To`). */
export function inboundRoutingIds(payload: Record<string, unknown>): Set<string> {
  const ids = new Set<string>();
  const to = payload["To"];
  if (typeof to === "string" && to) ids.add(digitsOnly(to));
  const entries = payload["entry"];
  if (Array.isArray(entries)) {
    for (const entry of entries) {
      if (!entry || typeof entry !== "object") continue;
      const e = entry as Record<string, unknown>;
      if (typeof e.id === "string" || typeof e.id === "number") ids.add(String(e.id));
      const changes = e.changes;
      if (!Array.isArray(changes)) continue;
      for (const change of changes) {
        const value = (change as Record<string, unknown> | null)?.value as Record<string, unknown> | undefined;
        const meta = value?.metadata as Record<string, unknown> | undefined;
        const pnid = meta?.phone_number_id;
        if (typeof pnid === "string" || typeof pnid === "number") ids.add(String(pnid));
      }
    }
  }
  return ids;
}

/** Meta GET handshake: does any connected org use this verify token? */
export function connectionVerifyTokens(connections: OrgMessagingConnection[]): string[] {
  const out: string[] = [];
  for (const c of connections) {
    const token = (c.credentials as { webhookVerifyToken?: unknown }).webhookVerifyToken;
    if (typeof token === "string" && token) out.push(token);
  }
  return out;
}

/**
 * The connection an inbound request belongs to, or null when ambiguous.
 * One verified connection → it. Several → the one(s) whose receiving-account
 * id appears in the payload, provided they all belong to ONE org.
 */
export function pickInboundConnection(
  verified: OrgMessagingConnection[],
  payload: Record<string, unknown>,
): OrgMessagingConnection | null {
  if (verified.length === 1) return verified[0]!;
  if (verified.length === 0) return null;
  const ids = inboundRoutingIds(payload);
  const byRoute = verified.filter((c) => {
    const id = credentialRoutingId(c.credentials);
    return id !== null && ids.has(id);
  });
  const orgs = new Set(byRoute.map((c) => c.organizationId));
  return orgs.size === 1 ? byRoute[0]! : null;
}

/** The `secret` argument each provider's verifyWebhook expects. */
export function verificationSecret(creds: MessagingCredentials, requestUrl: string): string {
  switch (creds.channel) {
    case "whatsapp":
      // Twilio signs the full webhook URL with the account auth token.
      return creds.provider === "twilio" ? requestUrl : creds.appSecret;
    case "sms":
      return requestUrl;
    case "telegram":
      return creds.webhookSecret;
    case "instagram":
    case "facebook_messenger":
      return creds.appSecret;
    default:
      return "";
  }
}

/** Meta/Telegram post JSON; Twilio posts application/x-www-form-urlencoded. */
export function parseInboundBody(rawBody: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(rawBody);
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : null;
  } catch {
    const form = new URLSearchParams(rawBody);
    const out: Record<string, unknown> = {};
    for (const [k, v] of form) out[k] = v;
    return Object.keys(out).length > 0 ? out : null;
  }
}
