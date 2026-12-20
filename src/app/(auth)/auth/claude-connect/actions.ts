"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getCurrentUserContext, hasPermission } from "@/features/auth/permissions";
import { recordAuditEvent } from "@/features/audit/services";
import { checkAuthorizeParams, issueAuthorizationCode, type AuthorizeParams } from "@/lib/mcp/oauth";

/**
 * Consent decision for the Claude connector (OAuth authorize step).
 * Re-validates every parameter server-side — the form fields are untrusted —
 * and takes org + user ONLY from the session.
 */
export async function decideClaudeConnect(formData: FormData): Promise<void> {
  const field = (k: string) => {
    const v = formData.get(k);
    return typeof v === "string" && v.length > 0 ? v : undefined;
  };
  const params: AuthorizeParams = {
    response_type: field("response_type"),
    client_id: field("client_id"),
    redirect_uri: field("redirect_uri"),
    code_challenge: field("code_challenge"),
    code_challenge_method: field("code_challenge_method"),
    state: field("state"),
    scope: field("scope"),
  };
  const check = await checkAuthorizeParams(params);
  if (!check.ok) {
    // Non-redirectable: never send the browser to an unregistered URI.
    redirect("/auth/claude-connect?invalid=1");
  }

  const back = (q: Record<string, string>) => {
    const u = new URL(check.redirectUri);
    for (const [k, v] of Object.entries(q)) u.searchParams.set(k, v);
    if (check.state) u.searchParams.set("state", check.state);
    return u.toString();
  };

  const ctx = await getCurrentUserContext();
  const appUser = ctx.appUser;
  if (formData.get("decision") !== "allow" || !appUser?.organizationId || !hasPermission(ctx, "integrations.write")) {
    redirect(back({ error: "access_denied" }));
  }

  const code = await issueAuthorizationCode({
    organizationId: appUser.organizationId,
    userId: appUser.id,
    clientId: check.clientId,
    redirectUri: check.redirectUri,
    codeChallenge: check.codeChallenge,
  });

  await recordAuditEvent({
    actorUserId: appUser.id,
    organizationId: appUser.organizationId,
    action: "integrations.claude_connector.authorized",
    entityType: "oauth_client",
    metadata: { clientId: check.clientId, clientName: check.clientName, redirectHost: new URL(check.redirectUri).host, via: "oauth" },
  }).catch(() => undefined);

  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "";
  const proto = h.get("x-forwarded-proto") ?? "https";
  redirect(back({ code, iss: `${proto}://${host}` }));
}
