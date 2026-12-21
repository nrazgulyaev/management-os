import Link from "next/link";
import { redirect } from "next/navigation";
import { getCurrentOwnerContext } from "@/features/owner-portal/owner-context";
import { AnnualSummaryView } from "@/components/finance/annual-summary-view";
import { getOwnerAnnualSummary, getOwnerOrgId } from "@/features/finance/annual-summary-queries";

export const metadata = { title: "Annual summary" };
export const dynamic = "force-dynamic";

export default async function OwnerAnnualSummaryPage({
  searchParams,
}: {
  searchParams: Promise<{ year?: string }>;
}) {
  const owner = await getCurrentOwnerContext();
  if (!owner) redirect("/dashboard");
  const sp = await searchParams;
  const y = Number(sp.year);
  const year = Number.isInteger(y) && y >= 2000 && y <= 2100 ? y : new Date().getUTCFullYear() - 1;
  const orgId = await getOwnerOrgId(owner.ownerId);
  const data = orgId ? await getOwnerAnnualSummary(orgId, owner.ownerId, year) : null;
  return (
    <div className="px-7 md:px-9 py-7 flex flex-col gap-5">
      <div>
        <Link href="/owner/statements" className="text-[12px] underline">Back to statements</Link>
        <h1 className="owner-h1">Annual summary {year}</h1>
        <p className="owner-narr">
          A roll-up of your approved and paid monthly statements for {year}. It is not a tax filing.
        </p>
      </div>
      <form method="get" className="flex items-end gap-3">
        <label className="text-[12px]">
          Year
          <input name="year" type="number" defaultValue={year} min={2000} max={2100} className="block border rounded px-2 py-1 w-24" />
        </label>
        <button className="border rounded px-3 py-1 text-[13px]">Show</button>
        <a className="text-[13px] underline" href={`/api/owner/annual-summary?year=${year}`}>Download PDF</a>
      </form>
      {data ? <AnnualSummaryView summary={data.summary} /> : <p>No statements for {year}.</p>}
    </div>
  );
}
