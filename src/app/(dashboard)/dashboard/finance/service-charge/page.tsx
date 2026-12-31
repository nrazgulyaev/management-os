import Link from "next/link";
import { DbStatusNotice } from "@/components/admin/db-status";
import { FigureStrip, StateDot, VillaThumb, WorkCard, WorkEmpty, WorkHead, WorkLinks } from "@/components/dashboard/work-page";
import { BillLines, ChargeBar, ChargeTools, MadeOfSheet } from "@/components/finance/service-charge-parts";
import { CancelBillsButton, ChargeVillaButton, CorrectionButton, IssueButton, RemoveCorrectionButton, SetUpAllButton, SetUpButton } from "@/components/finance/service-charge-forms";
import { requireOrgId } from "@/features/auth/require-org";
import { addMonths, monthName, readMonth } from "@/features/finance/month-pure";
import { getVillaHeroUrls } from "@/features/owner-portal/get-owner-insights";
import type { Problem } from "@/features/service-charge/bill-pure";
import { madeOf } from "@/features/service-charge/made-of-pure";
import { monthEnd } from "@/features/service-charge/norm-pure";
import { billsOfRun, draftOf, listComplexes, runOf, statementsOf } from "@/features/service-charge/queries";
import { requireDb } from "@/lib/db/client";
import { formatMoneyMinor } from "@/lib/money";
import { baliDate } from "@/lib/stay-dates";

export const metadata = { title: "Service charge" };
export const dynamic = "force-dynamic";

type Fix = Problem["fix"] | "statements";
type Stop = Omit<Problem, "fix"> & { fix?: Fix };
const PATH = "/dashboard/finance/service-charge";

export default async function ServiceChargePage({ searchParams }: { searchParams: Promise<{ complex?: string; month?: string }> }) {
  const sp = await searchParams;
  const organizationId = await requireOrgId();
  const today = baliDate();
  const month = readMonth(sp.month, addMonths(today.slice(0, 7), -1));
  const complexes = await listComplexes(organizationId);
  const complex = complexes.find((c) => c.id === sp.complex) ?? complexes.find((c) => c.setUp) ?? complexes[0];
  const head = (actions?: React.ReactNode) => (
    <WorkHead crumb={{ href: "/dashboard/finance", label: "Finance" }} title="Service charge" lead="What it costs to run the complex, divided between the villas, with a bill for every owner." actions={actions} />
  );
  if (!complex) {
    return (
      <div className="work">
        {head()}
        <DbStatusNotice />
        <WorkEmpty title="No villas yet" actions={<Link href="/dashboard/villas" className="btn btn-primary">Add villas</Link>}>
          Add a complex and its villas with their area. The service charge is split by square metres.
        </WorkEmpty>
      </div>
    );
  }
  const db = requireDb();
  const tools = <ChargeTools path={PATH} complexes={complexes} projectId={complex.id} month={month} />;
  const without = complexes.filter((c) => !c.setUp && c.id !== complex.id);
  const others = without.length > 0 && (
    <section className="sc-todo">
      <h2>No service charge yet in {without.length === 1 ? without[0]!.name : `${without.length} other complexes`}</h2>
      <ul>
        <li>
          <span>{without.length > 1 ? `${without.map((c) => c.name).join(", ")}. ` : ""}Owners there are not charged until it is set up. You then add the people and the prices.</span>
          <SetUpAllButton projectIds={without.map((c) => c.id)} />
        </li>
      </ul>
    </section>
  );
  const draft = complex.setUp ? await draftOf(db, organizationId, complex.id, month) : null;
  if (!draft) {
    return (
      <div className="work">
        {head()}
        {tools}
        {others}
        <WorkEmpty photo="villa-hillside" title={`Set up ${complex.name}`} actions={<SetUpButton projectId={complex.id} />}>
          You start with common electricity and water, the office, repairs and materials. Then add the people who work in the complex. Nothing is charged until you issue the first bills.
        </WorkEmpty>
      </div>
    );
  }

  const run = await runOf(db, organizationId, complex.id, month);
  const saved = run ? await billsOfRun(organizationId, run.id) : [];
  const statements = await statementsOf(db, organizationId, complex.id, month);
  const { result, settings, villas, corrections, items } = draft;
  const bills = run ? saved.map((b) => ({ ...b, href: `${PATH}/bill/${b.id}` })) : result.bills.map((b) => ({ ...b, href: null }));
  const total = run ? run.totalMinor : result.totalMinor;
  const currency = run?.currency ?? settings.currency;
  const money = (minor: bigint) => formatMoneyMinor(minor, currency);
  const short = (minor: bigint) => formatMoneyMinor(minor, currency, { compact: true });
  const sum = (key: "serviceMinor" | "utilitiesMinor" | "extrasMinor") => bills.reduce((s, b) => s + b[key], 0n);
  const most = bills.reduce((m, b) => (b.totalMinor > m ? b.totalMinor : m), 0n);
  const photos = await getVillaHeroUrls(bills.map((b) => b.villaId)).catch((): Record<string, string> => ({}));
  const ownersOf = new Map(villas.map((v) => [v.id, v]));
  const villaOpts = villas.map((v) => ({ id: v.id, label: [v.code, v.name].filter(Boolean).join(" · ") }));
  const over = today > monthEnd(month);
  const stops: Stop[] = result.problems.filter((p) => p.level === "stop");
  if (over && statements.final.length > 0) {
    stops.push({ level: "stop", text: `Owner statements for ${statements.final.join(", ")} are already approved or sent, without this charge. Void them first.`, fix: "statements" });
  }
  const notes = result.problems.filter((p) => p.level === "note");
  if (!items.some((i) => i.source === "staff")) notes.unshift({ level: "note", text: "No salaries are in the charge yet. Add the guard, the cleaners, the gardener and the concierge.", fix: "items" });
  const noOwner = bills.filter((b) => (ownersOf.get(b.villaId)?.owners.length ?? 0) === 0);
  const area = villas.reduce((s, v) => s + (v.areaSqm ?? 0), 0);
  const q = `complex=${complex.id}&month=${month}`;
  const FIX: Record<NonNullable<Fix>, { href: string; label: string }> = {
    items: { href: `${PATH}/settings?${q}`, label: "Open settings" },
    prices: { href: `${PATH}/settings?${q}#prices`, label: "Set prices" },
    villas: { href: `${PATH}/settings?${q}#villas`, label: "Open villas" },
    meters: { href: `/dashboard/utilities/month?${q}`, label: "Enter readings" },
    payroll: { href: "/dashboard/payroll", label: "Open payroll" },
    statements: { href: "/dashboard/finance/statements", label: "Open statements" },
    expenses: { href: `/dashboard/finance/expenses?month=${month}`, label: "Open expenses" },
  };
  const made = madeOf({
    currency, items, prices: draft.prices, cleaningsPerWeek: settings.cleaningsPerWeek, extraCleaningMinor: settings.extraCleaningMinor, laundryKgMinor: settings.laundryKgMinor,
    billed: bills.flatMap((b) => b.lines), worked: run ? undefined : new Map(result.items.map((i) => [i.name, i.how])),
  });

  return (
    <div className="work">
      {head(
        <>
          <ChargeVillaButton projectId={complex.id} villas={villaOpts} today={today} />
          {run ? (
            <CancelBillsButton projectId={complex.id} month={month} />
          ) : (
            over && stops.length === 0 && <IssueButton projectId={complex.id} month={month} seenTotal={total.toString()} totalText={money(total)} villas={bills.length} />
          )}
        </>,
      )}
      <DbStatusNotice />
      {tools}
      {others}

      {!run && (stops.length > 0 || !over) && (
        <section className="sc-todo">
          <h2>{stops.length > 0 ? "Before the bills can be issued" : `${monthName(month)} is not over yet`}</h2>
          {stops.length === 0 && <p>The figures below are what has been recorded so far. Issue the bills after the last day of the month.</p>}
          <ul>
            {stops.map((p) => (
              <li key={p.text}>
                <span>{p.text}</span>
                {p.fix && <Link href={FIX[p.fix].href}>{FIX[p.fix].label}</Link>}
              </li>
            ))}
          </ul>
        </section>
      )}

      <FigureStrip
        lead={{ label: run ? `Billed for ${monthName(month)}` : `To bill for ${monthName(month)}`, value: short(total).replace(/^IDR\s/, ""), sub: run ? `${currency}. Issued ${run.issuedAt.toLocaleDateString("en-GB", { day: "numeric", month: "long", timeZone: "Asia/Makassar" })}${run.issuedBy ? ` by ${run.issuedBy}` : ""}` : `${currency}. Draft, owners do not see it` }}
        rest={[
          { label: "Service charge", value: short(sum("serviceMinor")), sub: area > 0 ? `${money(sum("serviceMinor") / BigInt(Math.max(1, Math.round(area))))} per m²` : undefined },
          { label: "Electricity and water of villas", value: short(sum("utilitiesMinor")), sub: "by each villa's meters" },
          { label: "Extras", value: short(sum("extrasMinor")), sub: "extra cleanings, laundry, orders" },
        ]}
      />

      <WorkCard
        title="By villa"
        count={bills.length}
        note={noOwner.length > 0 ? `${noOwner.map((b) => b.code).join(", ")}: no owner is recorded, so our company carries this part.` : undefined}
        aside={!run && <CorrectionButton projectId={complex.id} month={month} villas={villaOpts} />}
      >
        <ul className="sc-key" aria-hidden>
          <li data-part="service">Service charge</li>
          <li data-part="utility">Electricity and water</li>
          <li data-part="extra">Extras</li>
        </ul>
        <div className="sc-villas">
          {bills.map((b) => {
            const v = ownersOf.get(b.villaId);
            return (
              <details key={b.villaId}>
                <summary>
                  <VillaThumb url={photos[b.villaId]} code={b.code} />
                  <span className="who">
                    <b>{b.code}</b>
                    <small>{v?.owners.join(", ") || "No owner"}</small>
                  </span>
                  <span className="part">
                    {b.areaPercent === null ? "No area" : `${b.areaPercent.toLocaleString("en-US", { maximumFractionDigits: 1 })}%`}
                    {b.areaSqm !== null && <small>{b.areaSqm} m²</small>}
                  </span>
                  <ChargeBar bill={b} most={most} />
                  <strong>{money(b.totalMinor)}</strong>
                </summary>
                <BillLines bill={b} currency={currency} />
                {b.href && (
                  <Link className="btn btn-secondary" href={b.href}>
                    Open the bill
                  </Link>
                )}
              </details>
            );
          })}
        </div>
      </WorkCard>

      <MadeOfSheet
        title={`What ${complex.name} pays for`}
        lead={`Everything in the service charge, with the amounts of ${monthName(month)} for the whole complex. Owners see their own part, and for people only the jobs and one total.`}
        madeOf={made}
        currency={currency}
        side={
          <Link href={`${PATH}/settings?${q}`} className="btn btn-secondary">
            Change
          </Link>
        }
        foot={made.undecided.length > 0 && <p className="foot">Not decided yet and not charged: {made.undecided.map((n) => n.toLowerCase()).join(", ")}. Owners do not see {made.undecided.length === 1 ? "it" : "them"}.</p>}
      />

      {!run && corrections.length > 0 && (
        <WorkCard title="Corrections" count={corrections.length}>
          <ul className="sc-plain">
            {corrections.map((c) => (
              <li key={c.id}>
                <span>
                  {c.name}
                  <small>{ownersOf.get(c.villaId)?.code}</small>
                </span>
                <b>{formatMoneyMinor(c.amountMinor, c.currency)}</b>
                <RemoveCorrectionButton projectId={complex.id} id={c.id} />
              </li>
            ))}
          </ul>
        </WorkCard>
      )}

      {(run ? statements.drafts.length > 0 : notes.length > 0) && (
        <section className="sc-notes">
          {run ? (
            <p>
              <StateDot tone="warn">Statements to make again</StateDot> The draft statements for {statements.drafts.join(", ")} may have been made before these bills. Create them again so that they include the bill. <Link href="/dashboard/finance/statements">Open statements</Link>
            </p>
          ) : (
            notes.map((p) => (
              <p key={p.text}>
                {p.text} {p.fix && <Link href={FIX[p.fix].href}>{FIX[p.fix].label}</Link>}
              </p>
            ))
          )}
        </section>
      )}
      <WorkLinks
        label="More about the service charge"
        links={[
          { href: `/dashboard/utilities/month?${q}`, label: "Meters and laundry" },
          { href: `${PATH}/settings?${q}`, label: "What is in the charge" },
          { href: `/dashboard/finance/expenses?month=${month}`, label: "Expenses" },
          { href: "/dashboard/finance/statements", label: "Owner statements" },
        ]}
      />
    </div>
  );
}
