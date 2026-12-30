/** Your own sign-in: password, two-step sign-in, other devices, and who tried to get in. */

import Link from "next/link";
import { FigureStrip, StateDot, WorkCard, WorkHead, type Tone } from "@/components/dashboard/work-page";
import { getCurrentAppUser } from "@/features/auth/current-user";
import { getCurrentAuthUser } from "@/lib/supabase/server";
import { getMfaStatus } from "@/features/security-baseline/mfa-services";
import { listMyLoginAttempts, listMySecurityEvents, summarizeMyAccountSecurity } from "@/features/auth/account-security-services";
import { eventTypeLabel, type SecurityEventType } from "@/features/security-baseline/security-events-pure";
import { DisableMfaButton, StartEnrolmentButton } from "@/components/security/mfa-buttons";
import { ChangePasswordForm, SignOutOtherSessionsButton } from "@/components/settings/account-security-buttons";
import { showDate, showMoment } from "@/lib/display";
import { baliDate, stayDay } from "@/lib/stay-dates";

export const metadata = { title: "Your security · Settings" };
export const dynamic = "force-dynamic";

const EVENT: Partial<Record<SecurityEventType, string>> = {
  login_failed: "Sign-in failed",
  login_locked: "Sign-in locked for a while",
  login_succeeded: "Signed in",
  mfa_enrolled: "Two-step sign-in started",
  mfa_verified: "Code from the app accepted",
  mfa_failed: "Wrong code from the app",
  mfa_recovery_used: "Backup code used",
  mfa_disabled: "Two-step sign-in switched off",
  mfa_revoked: "Two-step sign-in removed",
};
const SEVERITY: Record<string, Tone> = { info: "quiet", warning: "warn", critical: "danger" };
const WHY: Record<string, string> = { invalid_credentials: "Wrong email or password", email_locked: "Too many tries", ip_locked: "Too many tries" };

export default async function AccountSecurityPage() {
  const me = await getCurrentAppUser();
  if (!me) {
    return (
      <div className="work">
        <WorkHead crumb={{ href: "/dashboard/settings", label: "Settings" }} title="Your security" lead="Sign in to manage your password and two-step sign-in." />
      </div>
    );
  }

  const [auth, mfa, summary, attempts, events] = await Promise.all([
    getCurrentAuthUser(),
    getMfaStatus(me.id),
    summarizeMyAccountSecurity(me.id),
    listMyLoginAttempts(me.id, 20),
    listMySecurityEvents(me.id, 20),
  ]);
  const since = (auth?.last_sign_in_at as string | null | undefined) ?? null;
  const day = (iso: string) => stayDay(baliDate(new Date(iso)));
  // Sign-ins are in their own list, so the second list keeps only the rest.
  const other = events.filter((e) => !["login_failed", "login_succeeded"].includes(e.eventType));

  return (
    <div className="work">
      <WorkHead crumb={{ href: "/dashboard/settings", label: "Settings" }} title="Your security" lead={`Only about your own login, ${me.email}.`} />

      <FigureStrip
        lead={{
          label: "Two-step sign-in",
          value: mfa.verified ? "On" : mfa.pendingEnrolment ? "Half done" : "Off",
          sub: mfa.verified ? "A password alone does not open your account" : mfa.pendingEnrolment ? "Enter one code from the app to finish" : "Anyone with your password can get in",
        }}
        rest={[
          { label: "Backup codes left", value: mfa.activeRecoveryCodeCount, sub: mfa.verified ? `${mfa.usedRecoveryCodeCount} used so far` : "You get 10 when you switch it on", tone: mfa.verified && mfa.activeRecoveryCodeCount < 3 ? "warn" : undefined },
          { label: "Failed sign-ins, 30 days", value: summary.failedAttemptsLast30Days, sub: summary.lastFailedLoginAt ? `Last one ${day(summary.lastFailedLoginAt)}` : "Nobody has tried", tone: summary.failedAttemptsLast30Days > 0 ? "warn" : undefined },
          { label: "Last sign-in", value: summary.lastSuccessfulLoginAt ? day(summary.lastSuccessfulLoginAt) : "None yet", sub: summary.lastSuccessfulLoginAt ? showMoment(summary.lastSuccessfulLoginAt).split(", ")[1] : "Recorded from your next sign-in" },
        ]}
      />

      <div className="set-pair">
        <WorkCard title="Two-step sign-in">
          {mfa.verified ? (
            <>
              <p className="case-none">
                On since {showDate(mfa.verifiedAt)}. If you lose the phone with the app, use a backup code instead of the code from the app.
              </p>
              <div className="set-go">{mfa.factorId && <DisableMfaButton factorId={mfa.factorId} />}</div>
            </>
          ) : mfa.pendingEnrolment ? (
            <>
              <p className="case-none">One step is left: a six-digit code from the app. If you did not add the account to the app, start again and you get a new key.</p>
              <div className="set-go">
                <Link href="/setup/mfa/verify" className="btn btn-accent">
                  Enter the code
                </Link>
                <StartEnrolmentButton again />
              </div>
            </>
          ) : (
            <>
              <p className="case-none">After the password you enter a six-digit code from an app on your phone, such as Google Authenticator or 1Password. It takes about two minutes to set up.</p>
              <StartEnrolmentButton />
            </>
          )}
        </WorkCard>

        <WorkCard title="New password">
          <ChangePasswordForm />
        </WorkCard>
      </div>

      <WorkCard title="Other devices" aside={<SignOutOtherSessionsButton />}>
        <p className="case-none">
          {since ? `You have been signed in here since ${showMoment(since)}. ` : ""}
          We cannot list your other phones and computers, but one button signs you out on all of them. This device stays signed in.
        </p>
      </WorkCard>

      <div className="set-pair">
        <WorkCard title="Sign-ins" count={attempts.length || undefined} note={attempts.length > 0 ? "The last 20" : undefined}>
          {attempts.length === 0 ? (
            <p className="case-none">Nothing recorded yet. Your next sign-in will be here.</p>
          ) : (
            <ul className="stays entries">
              {attempts.map((a) => (
                <li key={a.id}>
                  <div className="when">
                    <b>{showMoment(a.createdAt)}</b>
                    {/* A shortened fingerprint, never the address itself. */}
                    {a.ipHash && <small>IP fingerprint {a.ipHash.slice(0, 12)}</small>}
                  </div>
                  <StateDot tone={a.lockedUntil ? "danger" : a.succeeded ? "ok" : "warn"}>
                    {a.lockedUntil ? `Locked until ${showMoment(a.lockedUntil).split(", ")[1]}` : a.succeeded ? "Signed in" : (WHY[a.failureReason ?? ""] ?? "Failed")}
                  </StateDot>
                </li>
              ))}
            </ul>
          )}
        </WorkCard>

        <WorkCard title="Changes to your login" count={other.length || undefined}>
          {other.length === 0 ? (
            <p className="case-none">Nothing yet. A new password, two-step sign-in and used backup codes will be here.</p>
          ) : (
            <ul className="stays entries">
              {other.map((e) => (
                <li key={e.id}>
                  <div className="when">
                    <b>{EVENT[e.eventType as SecurityEventType] ?? eventTypeLabel(e.eventType as SecurityEventType)}</b>
                    <small>{showMoment(e.createdAt)}</small>
                  </div>
                  {e.severity !== "info" && <StateDot tone={SEVERITY[e.severity] ?? "warn"}>{e.severity === "critical" ? "Check this" : "Worth a look"}</StateDot>}
                </li>
              ))}
            </ul>
          )}
        </WorkCard>
      </div>

      <p className="set-side">See something you did not do? Sign out on other devices, set a new password, then tell your administrator.</p>
    </div>
  );
}
