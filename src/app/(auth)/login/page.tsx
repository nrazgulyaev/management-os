import { headers } from "next/headers";
import { safeNextPath } from "@/features/auth/session-gate-pure";
import { ArrowRight, CheckCircle2 } from "lucide-react";
import { AuthShell, AuthHead } from "@/components/auth/auth-shell";
import { resolveLoginPlatform, resolveTokenProduct } from "@/components/auth/auth-copy";
import { developmentUrl, managementUrl, subscriptionUrl } from "@/lib/marketing/cross-product-links";
import { LoginForm } from "./form";

export const metadata = { title: "Sign in" };
export const dynamic = "force-dynamic";

/**
 * RESKIN-AUTH-2 — login screen rebuilt onto the shared <AuthShell>
 * brick (cc-functional-handoff/auth · Auth Suite.html). Token-only
 * `.auth-*` classes, zero inline style.
 *
 * Visual only — the form's fields, forgot-password link, submit and
 * `signInAction` are unchanged (see ./form.tsx).
 */
export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ reset?: string; onboarded?: string; next?: string }>;
}) {
  const { isSupabaseAuthConfigured } = await import("@/lib/env");
  const supabaseReady = isSupabaseAuthConfigured();
  const h = await headers();
  const product = h.get("x-product") ?? "";
  const sp = await searchParams;
  const next = safeNextPath(sp.next);
  const plat = resolveLoginPlatform(product, next);
  const tokenProduct = resolveTokenProduct(plat.dataProduct);
  // The website has no accounts of its own: it points to the two systems. The
  // form stays only for the Claude connector, which signs in where it started.
  const chooseSystem = product === "subscription" && !next?.startsWith("/auth/claude-connect");

  const notice =
    sp.reset === "1"
      ? "Your password has been updated. Sign in with your new password."
      : sp.onboarded === "1"
        ? "Your workspace is ready. Sign in to get started."
        : null;

  return (
    <AuthShell
      dataProduct={tokenProduct}
      wordmarkSub={plat.wordmarkSub}
      tone={plat.tone}
      panelKicker={plat.panelKicker}
      testimonial={plat.testimonial}
      stats={plat.stats}
      footer={
        <span>
          © {new Date().getFullYear()} Arconique · {plat.domain}
        </span>
      }
    >
      <AuthHead eyebrow={plat.badge}>
        {plat.headPre}
        <em>{plat.headEm}</em>
      </AuthHead>
      <p className="auth-sub">{plat.sub}</p>

      {notice ? (
        <div className="auth-notice auth-notice-ok">
          <CheckCircle2 className="auth-notice-ic w-4 h-4" strokeWidth={1.7} />
          <span>{notice}</span>
        </div>
      ) : null}

      {chooseSystem ? (
        <div className="auth-stack auth-stack-tight">
          <a href={managementUrl("/login")} className="btn btn-ink btn-lg auth-submit">
            Management OS <ArrowRight className="w-4 h-4" strokeWidth={1.8} />
          </a>
          <a href={developmentUrl("/login")} className="btn btn-ink btn-lg auth-submit">
            Development OS <ArrowRight className="w-4 h-4" strokeWidth={1.8} />
          </a>
          <p className="field-help leading-relaxed">
            Villa owners sign in to Management OS. Investors and buyers sign in to Development OS.
          </p>
        </div>
      ) : (
        <LoginForm supabaseReady={supabaseReady} next={next ?? undefined} sso={plat.sso} />
      )}

      <div className="auth-foot-row">
        {plat.signup ? (
          <span>
            New here?{" "}
            {/* Absolute cross-product link: /signup lives on the subscription
                host. A Next <Link> would RSC-prefetch same-origin, hit the
                middleware 307 to subscription.arconique.com, and CORS-fail. A
                plain <a> to the canonical host skips the prefetch + the hop. */}
            <a href={subscriptionUrl("/signup")} className="auth-link">
              Start a trial
            </a>
          </span>
        ) : (
          <span className="muted">
            Access is provisioned by your Arconique administrator.
          </span>
        )}
      </div>
    </AuthShell>
  );
}
