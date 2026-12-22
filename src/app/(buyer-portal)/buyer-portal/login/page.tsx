import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { AlertTriangle, ArrowRight, MailOpen } from "lucide-react";
import { AuthShell, AuthHead } from "@/components/auth/auth-shell";
import { AUTH_PLATFORMS, resolveTokenProduct } from "@/components/auth/auth-copy";
import { getBuyerSession } from "@/lib/buyer-portal/session";
import { getCurrentAuthUser } from "@/lib/supabase/server";
import { signOutAction } from "@/features/auth/actions";
import { PendingButton } from "@/components/admin/pending-button";

export const metadata: Metadata = { title: "Sign in · Arconique Buyer Portal" };
export const dynamic = "force-dynamic";

/**
 * Buyer-portal sign-in.
 *
 * Buyers are invited from Development OS (Buyers → buyer → "Invite to
 * portal"), which creates their login and a one-time link to set a
 * password. After that they sign in with email + password on the shared
 * /login form; `next` brings them back here, and the sign-in action also
 * routes portal-only buyers to the dashboard by default.
 */
export default async function BuyerLoginPage() {
  if (await getBuyerSession()) redirect("/buyer-portal/dashboard");

  const auth = await getCurrentAuthUser();
  const plat = AUTH_PLATFORMS.buyer;
  const tokenProduct = resolveTokenProduct(plat.dataProduct);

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

      {auth ? (
        <>
          <div className="auth-notice auth-notice-warn">
            <AlertTriangle className="auth-notice-ic w-4 h-4" strokeWidth={1.7} />
            <span>
              This account does not have Buyer Portal access. If you are a
              buyer, sign out and sign in with the email Arconique invited.
            </span>
          </div>
          <div className="auth-stack auth-stack-tight">
            <p className="field-help">
              Signed in as <span className="font-mono">{auth.email}</span>
            </p>
            <form action={signOutAction}>
              <PendingButton className="btn btn-secondary btn-lg auth-submit">
                Sign out
              </PendingButton>
            </form>
          </div>
        </>
      ) : (
        <>
          <div className="auth-stack auth-stack-tight">
            <Link
              href="/login?next=/buyer-portal/dashboard"
              className="btn btn-accent btn-lg auth-submit"
              data-testid="buyer-login-signin"
            >
              Sign in <ArrowRight className="w-4 h-4" strokeWidth={1.8} />
            </Link>
          </div>
          <div className="auth-callout">
            <span className="auth-callout-ic">
              <MailOpen className="w-[15px] h-[15px]" strokeWidth={1.7} aria-hidden />
            </span>
            <span>
              <strong>First time here?</strong> Open the invitation link
              Arconique sent you to set your password. Link expired or
              password forgotten?{" "}
              <Link href="/forgot-password" className="auth-link">
                Reset your password
              </Link>
              .
            </span>
          </div>
        </>
      )}

      <div className="auth-foot-row">
        <span className="muted">
          Need help? Email{" "}
          <a href="mailto:hello@arconique.com" className="auth-link">
            hello@arconique.com
          </a>{" "}
          or contact your Arconique sales manager.
        </span>
      </div>
    </AuthShell>
  );
}
