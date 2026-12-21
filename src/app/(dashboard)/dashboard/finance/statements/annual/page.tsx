import Link from "next/link";
import { requireOrgId } from "@/features/auth/require-org";
import { AnnualSummaryView } from "@/components/finance/annual-summary-view";
import {
  getOwnerAnnualSummary,
  listOwnersWithStatementsInYear,
} from "@/features/finance/annual-summary-queries";

export const metadata = { title: "Annual owner summary" };
export const dynamic = "force-dynamic";

export default async function AnnualOwnerSummaryPage({
  searchParams,
}: {
  searchParams: Promise<{ year?: string; owner?: string }>;
}) {
  const sp = await searchParams;
  const orgId = await requireOrgId();
  const thisYear = new Date().getUTCFullYear();
  const y = Number(sp.year);
  const year = Number.isInteger(y) && y >= 2000 && y <= 2100 ? y : thisYear - 1;
  const owners = await listOwnersWithStatementsInYear(orgId, year);
  const ownerId = owners.some((o) => o.ownerId === sp.owner) ? sp.owner! : owners[0]?.ownerId;
  const data = ownerId ? await getOwnerAnnualSummary(orgId, ownerId, year) : null;

  return (
    <>
      <div className="page-header">
        <div className="left">
          <div className="crumb">
            <Link href="/dashboard">Dashboard</Link> / <Link href="/dashboard/finance">Finance</Link> /{" "}
            <Link href="/dashboard/finance/statements">Statements</Link> / <span>Annual summary</span>
          </div>
          <h1>Annual owner summary · {year}</h1>
          <p className="text-[13px] text-ink-3 mt-2 max-w-[680px]">
            Annual summary of monthly statements, built only from approved and paid statements. Not a tax filing.
          </p>
        </div>
      </div>
      <form className="flex flex-wrap items-end gap-3 mb-4" method="get">
        <label className="text-[12px] text-ink-3">
          Year
          <input name="year" type="number" defaultValue={year} min={2000} max={2100} className="block border border-line-soft rounded px-2 py-1 w-24" />
        </label>
        <label className="text-[12px] text-ink-3">
          Owner
          <select name="owner" defaultValue={ownerId} className="block border border-line-soft rounded px-2 py-1">
            {owners.map((o) => (
              <option key={o.ownerId} value={o.ownerId}>{o.ownerName} ({o.statementCount})</option>
            ))}
          </select>
        </label>
        <button className="border border-line-soft rounded px-3 py-1 text-[13px]">Show</button>
        {data && (
          <a className="text-[13px] underline" href={`/api/finance/annual-summary?ownerId=${data.ownerId}&year=${year}`}>
            Download PDF
          </a>
        )}
      </form>
      {data ? (
        <AnnualSummaryView summary={data.summary} />
      ) : (
        <p className="text-[13px] text-ink-3">No owners have approved or paid statements in {year}.</p>
      )}
    </>
  );
}
