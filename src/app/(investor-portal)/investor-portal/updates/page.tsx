import { brandedPageTitle } from "@/lib/branding/portal-metadata";
import { getViewerOrgBranding } from "@/lib/branding/branding-queries";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getInvestorSession } from "@/lib/investor-portal/session";
import { getPortalStrings } from "@/lib/investor-portal/translations";
import { PortalShell } from "@/components/investor-portal/portal-shell";
import { listSentUpdatesForInvestor } from "@/lib/development/server/investor-updates/updates";
import { normalizeLang } from "@/lib/development/investor-updates/update-pure";
import { formatDate } from "@/lib/utils";

export async function generateMetadata(): Promise<Metadata> {
  return {
    ...brandedPageTitle(await getViewerOrgBranding(), (name) => `Quarterly updates · ${name} Investor Portal`),
  };
}
export const dynamic = "force-dynamic";

export default async function PortalUpdatesPage() {
  const brandName = (await getViewerOrgBranding()).displayName;
  const session = await getInvestorSession();
  if (!session) redirect("/investor-portal/login");
  const strings = getPortalStrings(session.reportingLanguage);
  const items = await listSentUpdatesForInvestor(session.investorId, normalizeLang(session.reportingLanguage)).catch(() => []);

  return (
    <PortalShell strings={strings} investorName={session.investorLegalName} investorCode={session.investorCode} pageTitle="Quarterly updates">
      <div className="flex flex-col gap-5">
        <header>
          <div className="label">Updates</div>
          <h1 className="display mt-1.5 text-[26px] font-medium tracking-[-0.02em] text-ink sm:text-[29px]">Quarterly updates</h1>
          <p className="mt-1.5 max-w-2xl text-[13.5px] text-ink-3">
            Written reports from the {brandName} team for the projects you have a commitment in. Each one was reviewed and approved before it was sent.
          </p>
        </header>
        {items.length === 0 ? (
          <div className="rounded-xl border border-line bg-panel p-6 text-[13.5px] text-ink-3">No quarterly updates have been shared with you yet.</div>
        ) : (
          <ul className="flex flex-col gap-3">
            {items.map((u) => (
              <li key={u.id}>
                <Link href={`/investor-portal/updates/${u.id}`} className="block rounded-xl border border-line bg-panel p-4 transition-colors hover:border-line-strong">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <div className="font-mono text-[11px] uppercase tracking-wide text-ink-3">{u.projectName} · {u.periodLabel}</div>
                      <div className="mt-1 text-[15px] font-medium text-ink">{u.title}</div>
                      <div className="mt-1 text-[12px] text-ink-3">Sent {formatDate(u.sentAt, "short")}</div>
                    </div>
                    {!u.read ? <span className="rounded-full bg-amber px-2 py-0.5 text-[11px] font-semibold text-white">New</span> : null}
                  </div>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>
    </PortalShell>
  );
}
