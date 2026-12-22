import { brandedPageTitle } from "@/lib/branding/portal-metadata";
import { getViewerOrgBranding } from "@/lib/branding/branding-queries";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { z } from "zod";
import { getInvestorSession } from "@/lib/investor-portal/session";
import { getPortalStrings } from "@/lib/investor-portal/translations";
import { PortalShell } from "@/components/investor-portal/portal-shell";
import { getSentUpdateForInvestor, markUpdateRead } from "@/lib/development/server/investor-updates/updates";
import { normalizeLang } from "@/lib/development/investor-updates/update-pure";
import { formatDate } from "@/lib/utils";

export async function generateMetadata(): Promise<Metadata> {
  return {
    ...brandedPageTitle(await getViewerOrgBranding(), (name) => `Quarterly update · ${name} Investor Portal`),
  };
}
export const dynamic = "force-dynamic";

export default async function PortalUpdateDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await getInvestorSession();
  if (!session) redirect("/investor-portal/login");
  if (!z.string().uuid().safeParse(id).success) notFound();
  const strings = getPortalStrings(session.reportingLanguage);
  const u = await getSentUpdateForInvestor(session.investorId, id, normalizeLang(session.reportingLanguage)).catch(() => null);
  if (!u) notFound();
  await markUpdateRead(session.investorId, id).catch(() => undefined);

  return (
    <PortalShell strings={strings} investorName={session.investorLegalName} investorCode={session.investorCode} pageTitle="Quarterly update">
      <div className="flex flex-col gap-5">
        <Link href="/investor-portal/updates" className="inline-flex items-center gap-1 text-xs text-ink-tertiary transition-colors hover:text-ink">
          <ArrowLeft className="h-3.5 w-3.5" strokeWidth={1.75} />
          All updates
        </Link>
        <header>
          <div className="label">{u.projectName} · {u.periodLabel}</div>
          <h1 className="display mt-1.5 text-[24px] font-medium tracking-[-0.02em] text-ink sm:text-[27px]">{u.title}</h1>
          <p className="mt-1 text-[12px] text-ink-3">Sent {formatDate(u.sentAt, "short")}</p>
        </header>
        <article className="rounded-xl border border-line bg-panel p-5">
          <pre className="whitespace-pre-wrap font-sans text-[14px] leading-relaxed text-ink-2">{u.body}</pre>
        </article>
      </div>
    </PortalShell>
  );
}
