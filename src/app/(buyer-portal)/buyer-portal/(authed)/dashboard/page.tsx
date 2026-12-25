import { GlassStat, PortalHeading } from "@/components/layout/portal-page-header";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Building, CreditCard, FileText } from "lucide-react";
import { BuyerShell } from "@/components/buyer-portal/buyer-shell";
import { getDb } from "@/lib/db/client";
import { getBuyerSession } from "@/lib/buyer-portal/session";
import { eq } from "drizzle-orm";
import { buyerUnitAssignments } from "@/lib/db/schema/buyers";
import { listBuyerProgressReports } from "@/lib/buyer-portal/reports";

export const metadata: Metadata = { title: "Dashboard · Buyer Portal" };
export const dynamic = "force-dynamic";

const QUICK_LINKS = [
  { href: "/buyer-portal/units", title: "My villas", text: "Status and key dates of each villa", Icon: Building },
  { href: "/buyer-portal/payments", title: "Payments", text: "Your schedule, invoices and receipts", Icon: CreditCard },
  { href: "/buyer-portal/documents", title: "Documents", text: "Contract, plans and permits", Icon: FileText },
];

function shortDate(isoDay: string): string {
  return new Date(`${isoDay}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
}

export default async function BuyerDashboard() {
  const session = await getBuyerSession();
  if (!session) redirect("/buyer-portal/login");
  const db = getDb();
  if (!db) redirect("/buyer-portal/login");
  const buyer = session;

  const assignments = await db
    .select()
    .from(buyerUnitAssignments)
    .where(eq(buyerUnitAssignments.buyerId, buyer.buyerId));

  // No RLS — scope reports to the buyer's own projects (newest 5).
  const reports = await listBuyerProgressReports(buyer.buyerId, 5);

  const latest = reports[0];
  const progress =
    latest?.currentProgressPercentage != null ? Math.round(Number(latest.currentProgressPercentage)) : null;

  return (
    <BuyerShell buyerName={buyer.displayName} buyerCode={buyer.buyerCode}>
      <PortalHeading
        photo="project-aerial"
        title={`Welcome back, ${buyer.displayName.split(" ")[0]}`}
        lead="Follow the construction of your villa and see what comes next."
      >
        <GlassStat label={assignments.length === 1 ? "Your villa" : "Your villas"} value={assignments.length} />
        {progress !== null && <GlassStat label="Construction complete" value={`${progress}%`} />}
        {latest && <GlassStat label="Latest report" value={shortDate(latest.reportingPeriodEnd)} />}
      </PortalHeading>

      <div className="grid gap-4 md:grid-cols-3">
        {QUICK_LINKS.map(({ href, title, text, Icon }) => (
          <Link key={href} href={href} className="portal-tile">
            <Icon className="h-5 w-5" strokeWidth={1.5} />
            <span className="t">{title}</span>
            <span className="d">{text}</span>
          </Link>
        ))}
      </div>

      {reports.length > 0 && (
        <section>
          <h3 className="text-sm font-medium text-ink-secondary mb-3">
            Latest progress
          </h3>
          <ul className="space-y-2">
            {reports.map((r) => (
              <li
                key={r.id}
                className="rounded-md border border-line-soft bg-surface p-4 flex items-center justify-between gap-4"
              >
                <div>
                  <div className="text-sm text-ink">
                    {r.nextMilestone ?? "Construction update"}
                  </div>
                  <div className="text-xs text-ink-tertiary mt-0.5">
                    Period ending {r.reportingPeriodEnd}
                    {r.currentProgressPercentage != null && (
                      <>
                        {" · "}
                        {Number(r.currentProgressPercentage).toFixed(0)}% complete
                      </>
                    )}
                  </div>
                </div>
                <Link
                  href={`/buyer-portal/reports/${r.id}`}
                  className="portal-link"
                >
                  Read
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
    </BuyerShell>
  );
}
