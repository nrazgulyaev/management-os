import { brandedPageTitle } from "@/lib/branding/portal-metadata";
import { getViewerOrgBranding } from "@/lib/branding/branding-queries";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { eq } from "drizzle-orm";
import { getInvestorSession } from "@/lib/investor-portal/session";
import { getPortalStrings } from "@/lib/investor-portal/translations";
import { PortalShell } from "@/components/investor-portal/portal-shell";
import { PayoutAccountForm } from "@/components/investor-portal/payout-account-form";
import { requireDb } from "@/lib/db/client";
import { investors } from "@/lib/db/schema/investor-capital";
import {
  getClassification,
  getPayoutAccountSummary,
  listBankRequests,
  type BankRequestView,
} from "@/lib/investor-bank/core";
import { PAYOUT_ACCOUNT_COOLING_OFF_HOURS } from "@/lib/investor-bank/pure";
import { APP_TIME_ZONE } from "@/lib/timezone";

export async function generateMetadata(): Promise<Metadata> {
  return {
    ...brandedPageTitle(await getViewerOrgBranding(), (name) => `Payout account · ${name} Investor Portal`),
  };
}
export const dynamic = "force-dynamic";

const fmt = (d: Date | null) =>
  d ? d.toLocaleString(undefined, { timeZone: APP_TIME_ZONE }) : "—";

function AccountLine({ a }: { a: BankRequestView }) {
  return (
    <div className="text-sm text-ink">
      {a.holderName} · {a.bankName} · <span className="font-mono">{a.accountMasked}</span> · {a.currency} · {a.country}
    </div>
  );
}

export default async function PayoutAccountPage() {
  const session = await getInvestorSession();
  if (!session) redirect("/investor-portal/login");
  const strings = getPortalStrings(session.reportingLanguage);
  const db = requireDb();
  const [inv] = await db
    .select({ organizationId: investors.organizationId })
    .from(investors)
    .where(eq(investors.id, session.investorId))
    .limit(1);
  if (!inv) redirect("/investor-portal/login");
  const orgId = inv.organizationId;
  const [summary, history, cls] = await Promise.all([
    getPayoutAccountSummary(db, orgId, session.investorId),
    listBankRequests(db, orgId, session.investorId),
    getClassification(db, orgId, session.investorId),
  ]);

  return (
    <PortalShell
      strings={strings}
      investorName={session.investorLegalName}
      investorCode={session.investorCode}
      pageTitle="Payout account"
    >
      <div className="flex flex-col gap-5">
        <header>
          <Link href="/investor-portal/profile" className="font-mono text-[11px] uppercase tracking-[0.08em] text-ink-tertiary hover:text-ink">
            ← Profile
          </Link>
          <h1 className="mt-1.5 font-display text-[29px] font-medium leading-none tracking-[-0.02em] text-ink">
            Payout account
          </h1>
          <p className="mt-1.5 text-[13.5px] text-ink-3">
            A new bank account must be approved by our team, then waits {PAYOUT_ACCOUNT_COOLING_OFF_HOURS} hours before it
            can receive a payout. Full account numbers are never shown after submission.
          </p>
        </header>

        <section className="rounded-[18px] border border-line bg-panel p-[22px] shadow-soft-card">
          <h3 className="mb-3 font-display text-[17px] font-medium text-ink">Current payout account</h3>
          {summary.active ? (
            <AccountLine a={summary.active} />
          ) : (
            <p className="text-sm text-ink-3">No approved payout account on file.</p>
          )}
          {summary.coolingOff && (
            <p className="mt-2 text-xs text-ink-3">
              New account <span className="font-mono">{summary.coolingOff.accountMasked}</span> approved — usable for
              payouts from {fmt(summary.coolingOff.usableFrom)}.
            </p>
          )}
          {summary.pending && (
            <p className="mt-2 text-xs text-ink-3">
              Pending approval: <span className="font-mono">{summary.pending.accountMasked}</span> submitted{" "}
              {fmt(summary.pending.submittedAt)}.
            </p>
          )}
        </section>

        <section className="rounded-[18px] border border-line bg-panel p-[22px] shadow-soft-card">
          <h3 className="mb-3 font-display text-[17px] font-medium text-ink">Request a new payout account</h3>
          <PayoutAccountForm pendingRequestId={summary.pending?.id ?? null} />
          <p className="mt-3 text-xs text-ink-tertiary">
            If you did not make a request you see here, contact us immediately.
          </p>
        </section>

        {history.length > 0 && (
          <section className="rounded-[18px] border border-line bg-panel p-[22px] shadow-soft-card">
            <h3 className="mb-3 font-display text-[17px] font-medium text-ink">History</h3>
            <ul className="space-y-2 text-sm">
              {history.map((h) => (
                <li key={h.id} className="flex flex-wrap gap-x-3 text-ink-2">
                  <span className="font-mono">{h.accountMasked}</span>
                  <span>{h.bankName}</span>
                  <span className="uppercase text-ink-3">{h.status}</span>
                  <span className="text-ink-3">{fmt(h.submittedAt)}</span>
                  {h.status === "rejected" && h.decisionNote && <span className="text-ink-3">— {h.decisionNote}</span>}
                </li>
              ))}
            </ul>
          </section>
        )}

        <section className="rounded-[18px] border border-line bg-panel p-[22px] shadow-soft-card">
          <h3 className="mb-3 font-display text-[17px] font-medium text-ink">Investor classification</h3>
          {cls ? (
            <dl className="grid grid-cols-1 gap-x-6 gap-y-2 text-sm md:grid-cols-2">
              <div><dt className="text-ink-3">Type</dt><dd>{cls.investorKind}</dd></div>
              <div><dt className="text-ink-3">Residency</dt><dd>{cls.residencyStatus.replace("_", "-")}{cls.taxResidencyCountry ? ` (${cls.taxResidencyCountry})` : ""}</dd></div>
              <div><dt className="text-ink-3">Accreditation</dt><dd>{cls.accreditation}</dd></div>
              <div><dt className="text-ink-3">PEP declaration</dt><dd>{cls.isPep ? "Yes" : "No"}</dd></div>
              {cls.sourceOfFunds && <div className="md:col-span-2"><dt className="text-ink-3">Source of funds</dt><dd>{cls.sourceOfFunds}</dd></div>}
            </dl>
          ) : (
            <p className="text-sm text-ink-3">Not classified yet. Our team records this during onboarding. Contact your account manager to update it.</p>
          )}
        </section>
      </div>
    </PortalShell>
  );
}
