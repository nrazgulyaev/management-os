import type { Metadata } from "next";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { AlertTriangle, ShieldCheck } from "lucide-react";
import { sql } from "drizzle-orm";
import { AuthShell, AuthHead } from "@/components/auth/auth-shell";
import { resolveAuthPlatform, resolveTokenProduct } from "@/components/auth/auth-copy";
import { getCurrentUserContext, hasPermission } from "@/features/auth/permissions";
import { loginRedirectPath } from "@/features/auth/session-gate-pure";
import { getDb, rowsOf } from "@/lib/db/client";
import { checkAuthorizeParams, type AuthorizeParams } from "@/lib/mcp/oauth";
import { decideClaudeConnect } from "./actions";

/**
 * OAuth authorization endpoint + consent screen for the Claude connector
 * (advertised as `authorization_endpoint` in
 * /.well-known/oauth-authorization-server). Lives under /auth so it is
 * reachable on every product host.
 */
export const metadata: Metadata = { title: "Connect Claude · Arconique" };
export const dynamic = "force-dynamic";

const KEYS = [
  "response_type",
  "client_id",
  "redirect_uri",
  "code_challenge",
  "code_challenge_method",
  "state",
  "scope",
  "resource",
] as const;

export default async function ClaudeConnectPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const raw = await searchParams;
  const params: AuthorizeParams = {};
  for (const k of KEYS) {
    const v = raw[k];
    if (typeof v === "string") params[k] = v;
  }
  const h = await headers();
  const plat = resolveAuthPlatform(h.get("x-product"));
  const shell = (children: React.ReactNode) => (
    <AuthShell
      dataProduct={resolveTokenProduct(plat.dataProduct)}
      wordmarkSub={plat.wordmarkSub}
      tone={plat.tone}
      panelKicker={plat.panelKicker}
      testimonial={plat.testimonial}
      stats={plat.stats}
      footer={<span>© {new Date().getFullYear()} Arconique · {plat.domain}</span>}
    >
      {children}
    </AuthShell>
  );
  const problem = (text: string) =>
    shell(
      <>
        <AuthHead eyebrow="Claude connector">
          Can&apos;t <em>connect</em>
        </AuthHead>
        <div className="auth-notice auth-notice-warn">
          <AlertTriangle className="auth-notice-ic w-4 h-4" strokeWidth={1.7} />
          <span>{text}</span>
        </div>
      </>,
    );

  if (raw.invalid) return problem("This connection request is invalid or has expired. Start again from Claude.");

  const check = await checkAuthorizeParams(params);
  if (!check.ok) {
    if (check.redirectable && check.redirectUri) {
      const u = new URL(check.redirectUri);
      u.searchParams.set("error", check.error);
      if (check.state) u.searchParams.set("state", check.state);
      redirect(u.toString());
    }
    return problem(`${check.error}. Start again from Claude.`);
  }

  const ctx = await getCurrentUserContext();
  if (!ctx.appUser) {
    const qs = new URLSearchParams(params as Record<string, string>).toString();
    redirect(loginRedirectPath("/auth/claude-connect", `?${qs}`));
  }
  if (!ctx.appUser.organizationId || !hasPermission(ctx, "integrations.write")) {
    return problem(
      "Only an admin with integrations access (director or operations manager) can connect Claude to this workspace.",
    );
  }

  const db = getDb();
  const [org] = db
    ? rowsOf<{ name: string }>(
        await db.execute(
          sql`SELECT COALESCE(display_name, name) AS name FROM organizations WHERE id = ${ctx.appUser.organizationId}`,
        ),
      )
    : [];
  const redirectHost = new URL(check.redirectUri).host;

  return shell(
    <>
      <AuthHead eyebrow="Claude connector">
        Allow <em>{check.clientName}</em> to read {org?.name ?? "your workspace"}?
      </AuthHead>
      <p className="auth-sub">
        Claude will be able to read villas, bookings, operations, owner statements and payouts, and
        for developers units, leads, payment schedules and capital calls. It is read-only: it cannot
        change anything. You can disconnect any time in Settings → Claude connector.
      </p>
      <div className="auth-notice auth-notice-ok">
        <ShieldCheck className="auth-notice-ic w-4 h-4" strokeWidth={1.7} />
        <span>
          Signed in as {ctx.appUser.email}. After you allow, you&apos;ll return to {redirectHost}.
        </span>
      </div>
      <form action={decideClaudeConnect} className="auth-stack">
        {KEYS.map((k) =>
          params[k] ? <input key={k} type="hidden" name={k} value={params[k]} /> : null,
        )}
        <button type="submit" name="decision" value="allow" className="btn btn-accent btn-lg auth-submit">
          Allow read-only access
        </button>
        <button type="submit" name="decision" value="deny" className="btn btn-ghost btn-lg auth-submit">
          Cancel
        </button>
      </form>
    </>,
  );
}
