import Link from "next/link";
import { FigureStrip, WorkCard, WorkEmpty, WorkHead } from "@/components/dashboard/work-page";
import { ReadingRows } from "@/components/utilities/reading-rows";
import { listUtilityReadings } from "@/features/utilities/services";
import { listVillas } from "@/features/villas/services";
import { monthName } from "@/features/finance/month-pure";
import { baliDate, stayDay } from "@/lib/stay-dates";

export const metadata = { title: "Meter readings" };
export const dynamic = "force-dynamic";

export default async function ReadingsPage() {
  const [readings, villas] = await Promise.all([listUtilityReadings({ limit: 200 }), listVillas()]);
  const names = new Map(villas.map((v) => [v.id, v.name || v.unitCode]));
  const rows = readings.map((r) => ({ ...r, place: (r.villaId && names.get(r.villaId)) || r.villaCode || r.projectName || "Shared", day: baliDate(new Date(r.readingAt)) }));
  const months = [...new Set(rows.map((r) => r.day.slice(0, 7)))];
  const now = baliDate().slice(0, 7);
  const last = rows[0];
  const month = (m: string) => {
    const list = rows.filter((r) => r.day.startsWith(m));
    return (
      <WorkCard key={m} title={monthName(m)} count={list.length}>
        <ReadingRows rows={list} />
      </WorkCard>
    );
  };
  return (
    <div className="work">
      <WorkHead
        crumb={{ href: "/dashboard/utilities", label: "Utilities" }}
        title="Meter readings"
        lead="Everything the team wrote down, newest first."
        actions={
          <Link href="/dashboard/utilities/month" className="btn btn-primary">
            Read the meters
          </Link>
        }
      />
      {!last ? (
        <WorkEmpty photo="villa-courtyard" title="No readings yet" actions={<Link href="/dashboard/utilities/month" className="btn btn-primary">Read the meters</Link>}>
          Read every meter on the last day of the month. The costs and the bills for owners are made from it.
        </WorkEmpty>
      ) : (
        <>
          <FigureStrip
            lead={{ label: `Written down in ${monthName(now)}`, value: rows.filter((r) => r.day.startsWith(now)).length, sub: `Last one ${stayDay(last.day)}` }}
            rest={[{ label: "Meters read", value: new Set(rows.filter((r) => r.day.startsWith(now)).map((r) => r.utilityAccountId)).size, sub: "This month" }]}
          />
          {months.slice(0, 2).map(month)}
          {months.length > 2 && (
            <details className="ut-older">
              <summary>Earlier months</summary>
              {months.slice(2).map(month)}
            </details>
          )}
        </>
      )}
    </div>
  );
}
