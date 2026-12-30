import Link from "next/link";
import { FigureStrip, WorkCard, WorkEmpty, WorkHead, WorkLinks } from "@/components/dashboard/work-page";
import { AddLaundryButton, AddMeterButton, ReadingsForm, RemoveLaundryButton } from "@/components/finance/service-charge-forms";
import { ChargeTools } from "@/components/finance/service-charge-parts";
import { requireOrgId } from "@/features/auth/require-org";
import { requirePermission } from "@/features/auth/permissions";
import { monthName, readMonth } from "@/features/finance/month-pure";
import { SERVES, UTILITY } from "@/features/service-charge/kinds";
import { monthEnd } from "@/features/service-charge/norm-pure";
import { laundryOf, listComplexes, metersOf, runOf, settingsOf, villasOf } from "@/features/service-charge/queries";
import { requireDb } from "@/lib/db/client";
import { formatMoneyMinor } from "@/lib/money";
import { baliDate, stayDay } from "@/lib/stay-dates";

export const metadata = { title: "Meters and laundry" };
export const dynamic = "force-dynamic";

const PATH = "/dashboard/utilities/month";

/** For the person who walks around with a notebook: every meter and every bag of linen on one page. */
export default async function MetersMonthPage({ searchParams }: { searchParams: Promise<{ complex?: string; month?: string }> }) {
  await requirePermission("utilities.write");
  const sp = await searchParams;
  const organizationId = await requireOrgId();
  const today = baliDate();
  const month = readMonth(sp.month, today.slice(0, 7));
  const complexes = await listComplexes(organizationId);
  const complex = complexes.find((c) => c.id === sp.complex) ?? complexes.find((c) => c.setUp) ?? complexes[0];
  const head = (actions?: React.ReactNode) => <WorkHead crumb={{ href: "/dashboard/utilities", label: "Utilities" }} title="Meters and laundry" lead="Read every meter on the last day of the month and write down the weight of the linen of each villa. The bills for owners are made from this." actions={actions} />;
  if (!complex) return <div className="work">{head()}<WorkEmpty title="No villas yet">Add a complex and its villas first.</WorkEmpty></div>;

  const db = requireDb();
  const [meters, laundry, villas, settings, run] = await Promise.all([
    metersOf(db, organizationId, complex.id, month),
    laundryOf(db, organizationId, complex.id, month),
    villasOf(db, organizationId, complex.id, month),
    settingsOf(db, organizationId, complex.id),
    runOf(db, organizationId, complex.id, month),
  ]);
  const codeOf = new Map(villas.map((v) => [v.id, v.code]));
  const opts = villas.map((v) => ({ id: v.id, label: v.code }));
  const read = meters.filter((m) => m.end !== null).length;
  const kg = laundry.reduce((s, l) => s + l.kg, 0);
  const show = (n: number | null) => (n === null ? "" : String(n));
  const lastDay = monthEnd(month) < today ? monthEnd(month) : today;

  return (
    <div className="work">
      {head(<AddMeterButton projectId={complex.id} villas={opts} />)}
      <ChargeTools path={PATH} complexes={complexes} projectId={complex.id} month={month} />
      {run && (
        <section className="fin-notice">
          <p>The bills for {monthName(month)} are issued, so nothing here can be changed.</p>
        </section>
      )}
      {meters.length === 0 ? (
        <WorkEmpty photo="villa-courtyard" title="No meters yet" actions={<AddMeterButton projectId={complex.id} villas={opts} />}>
          Add the meters of the common areas, the office and each villa. Prepaid meters are not needed here: record their top-ups as expenses.
        </WorkEmpty>
      ) : (
        <>
          <FigureStrip
            lead={{ label: `Read for ${monthName(month)}`, value: `${read} of ${meters.length}`, share: read / meters.length, sub: read === meters.length ? "all meters" : "meters" }}
            rest={[{ label: "Laundry", value: `${kg.toLocaleString("en-US", { maximumFractionDigits: 1 })} kg`, sub: laundry.length === 1 ? "1 entry" : `${laundry.length} entries` }]}
          />
          <WorkCard title="Meters" note="Before: the reading at the end of last month. Now: at the end of this one.">
            <ReadingsForm
              key={`${complex.id} ${month} ${meters.map((m) => m.id).join()}`}
              projectId={complex.id}
              month={month}
              locked={run !== null || `${month}-01` > today}
              rows={meters.map((m) => ({ id: m.id, place: m.villaId ? codeOf.get(m.villaId) ?? "Villa" : SERVES[m.serves], label: UTILITY[m.utility].name + (m.label.match(/ \(.*\)$/)?.[0] ?? ""), unit: UTILITY[m.utility].unit, start: show(m.start), end: show(m.end) }))}
            />
          </WorkCard>
        </>
      )}
      <WorkCard
        title="Laundry"
        count={laundry.length}
        aside={settings && !run && <AddLaundryButton projectId={complex.id} villas={opts} date={lastDay} today={today} supplier={settings.laundryBy === "supplier"} kgPrice={settings.laundryKgMinor === null ? null : formatMoneyMinor(settings.laundryKgMinor, settings.currency)} />}
      >
        {laundry.length === 0 ? (
          <p className="empty-note">{settings ? `Nothing was weighed in ${monthName(month)}.` : <>Set up the <Link href={`/dashboard/finance/service-charge?complex=${complex.id}`}>service charge</Link> of this complex to record laundry.</>}</p>
        ) : (
          <ul className="sc-plain">
            {laundry.map((l) => (
              <li key={l.id}>
                <span>
                  {l.code}, {l.kg.toLocaleString("en-US")} kg
                  <small>{[stayDay(l.date), l.inBase ? "in the service charge" : "extra cleaning", l.receipt && `receipt ${l.receipt}`].filter(Boolean).join(" · ")}</small>
                </span>
                <b>{formatMoneyMinor(l.amountMinor, l.currency)}</b>
                {!run && <RemoveLaundryButton projectId={complex.id} id={l.id} />}
              </li>
            ))}
          </ul>
        )}
      </WorkCard>
      <WorkLinks label="More" links={[{ href: "/dashboard/utilities/accounts", label: "Utility accounts" }, { href: "/dashboard/utilities/readings", label: "All readings" }, { href: "/dashboard/operations/housekeeping", label: "Housekeeping" }]} />
    </div>
  );
}
