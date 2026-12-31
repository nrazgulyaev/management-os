import Link from "next/link";
import { ChevronLeft, ChevronRight } from "lucide-react";
import type { Bill, Section } from "@/features/service-charge/bill-pure";
import type { MadeOf, MadeOfLine } from "@/features/service-charge/made-of-pure";
import type { Complex, SavedBill } from "@/features/service-charge/queries";
import { expenseTypeName } from "@/features/expenses/expense-types";
import { addMonths, monthName } from "@/features/finance/month-pure";
import { formatMoneyMinor } from "@/lib/money";
import { stayDay } from "@/lib/stay-dates";
import { PrintButton } from "./print-button";

export const SECTIONS: Record<Section, string> = { service: "Service charge", utility: "Electricity and water of the villa", extra: "Extras" };
type Parts = Pick<Bill, "serviceMinor" | "utilitiesMinor" | "extrasMinor" | "totalMinor">;

/** Which complex and which month. */
export function ChargeTools({ path, complexes, projectId, month }: { path: string; complexes: Pick<Complex, "id" | "name">[]; projectId: string; month: string }) {
  const at = (project: string, m: string) => `${path}?complex=${project}&month=${m}`;
  return (
    <div className="work-tools">
      <nav className="work-step fin-step" aria-label="Month">
        <Link href={at(projectId, addMonths(month, -1))} aria-label="Earlier">
          <ChevronLeft width={18} height={18} aria-hidden />
        </Link>
        <Link href={`${path}?complex=${projectId}`} title="Go to the usual month">
          {monthName(month)}
        </Link>
        <Link href={at(projectId, addMonths(month, 1))} aria-label="Later">
          <ChevronRight width={18} height={18} aria-hidden />
        </Link>
      </nav>
      {complexes.length > 1 && (
        <nav className="work-seg" aria-label="Complex">
          {complexes.map((c) => (
            <Link key={c.id} href={at(c.id, month)} aria-current={c.id === projectId ? "page" : undefined}>
              {c.name}
            </Link>
          ))}
        </nav>
      )}
    </div>
  );
}

/** Service, utilities and extras on one scale; the longest villa fills the row. */
export function ChargeBar({ bill, most }: { bill: Parts; most: bigint }) {
  const width = (minor: bigint) => (most > 0n && minor > 0n ? `${Number((minor * 1000n) / most) / 10}%` : "0");
  return (
    <span className="sc-bar" aria-hidden>
      <i data-part="service" style={{ width: width(bill.serviceMinor) }} />
      <i data-part="utility" style={{ width: width(bill.utilitiesMinor) }} />
      <i data-part="extra" style={{ width: width(bill.extrasMinor) }} />
    </span>
  );
}

export function BillLines({ bill, currency }: { bill: Pick<Bill, "lines">; currency: string }) {
  return (
    <div className="sc-lines">
      {(Object.keys(SECTIONS) as Section[]).map((section) => {
        const lines = bill.lines.filter((l) => l.section === section);
        if (lines.length === 0) return null;
        return (
          <section key={section}>
            <h3>
              {SECTIONS[section]}
              <b>{formatMoneyMinor(lines.reduce((s, l) => s + l.amountMinor, 0n), currency)}</b>
            </h3>
            <ul>
              {lines.map((l, i) => (
                <li key={i}>
                  <span>
                    {l.name}
                    {l.detail && <small>{l.detail}</small>}
                  </span>
                  <b>{formatMoneyMinor(l.amountMinor, currency)}</b>
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

/** What the service charge consists of, group by group. For the team with every salary, for the owner with one total of them. */
export function MadeOfSheet({ title, lead, side, madeOf, currency, foot }: { title: string; lead: string; side?: React.ReactNode; madeOf: MadeOf; currency: string; foot?: React.ReactNode }) {
  const known = (lines: MadeOfLine[]) => lines.filter((l) => l.amountMinor !== null);
  const list = (lines: MadeOfLine[]) => (
    <ul>
      {lines.map((l) => (
        <li key={l.name}>
          <span>
            {l.name}
            {l.how && <small>{l.how}</small>}
          </span>
          {l.amountMinor !== null && <b>{formatMoneyMinor(l.amountMinor, currency)}</b>}
        </li>
      ))}
    </ul>
  );
  const row = (name: string, lines: MadeOfLine[], totalMinor: bigint | null = known(lines).length > 1 ? known(lines).reduce((s, l) => s + l.amountMinor!, 0n) : null, note?: string) => (
    <section key={name}>
      <h3>
        {name}
        {totalMinor !== null && <span>{formatMoneyMinor(totalMinor, currency)}</span>}
        {note && <small>{note}</small>}
      </h3>
      {list(lines)}
    </section>
  );
  return (
    <section className="sc-made" aria-label={title}>
      <header>
        <div>
          <h2>{title}</h2>
          <p>{lead}</p>
        </div>
        {side}
      </header>
      {madeOf.groups.map((g) => row(g.title, g.lines, g.totalMinor, g.note))}
      {madeOf.own.length > 0 && <div className="own">{row("By what the villa used itself", madeOf.own)}</div>}
      {foot}
    </section>
  );
}

/** The bill of one villa as the owner gets it. */
export function BillSheet({ bill, photo, company }: { bill: SavedBill; photo?: string; company: string }) {
  const money = (minor: bigint) => formatMoneyMinor(minor, bill.currency);
  return (
    <article className="sc-sheet">
      <header>
        <div className="shot" style={photo ? { backgroundImage: `url(${JSON.stringify(photo)})` } : undefined}>
          <span>
            <b>{bill.code}</b>
            {[bill.villaName, bill.complex].filter(Boolean).join(", ")}
          </span>
        </div>
        <div className="sum">
          <p>{monthName(bill.month)}</p>
          <strong>{money(bill.totalMinor)}</strong>
          <p>
            Issued by {company} on {bill.issuedAt.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "Asia/Makassar" })}
          </p>
          <PrintButton />
        </div>
      </header>
      <dl>
        {bill.areaSqm !== null && bill.areaPercent !== null && (
          <div>
            <dt>Your part of the complex</dt>
            <dd>
              {bill.areaPercent.toLocaleString("en-US", { maximumFractionDigits: 2 })}%<small>{bill.areaSqm.toLocaleString("en-US")} m²</small>
            </dd>
          </div>
        )}
        <div>
          <dt>Cleanings with fresh linen</dt>
          <dd>
            {bill.cleaningsDone}
            <small>done, {bill.cleaningsIncluded} included</small>
          </dd>
        </div>
      </dl>
      <BillLines bill={bill} currency={bill.currency} />
      <p className="total">
        Total <b>{money(bill.totalMinor)}</b>
      </p>
      {bill.also.length > 0 && (
        <section className="also">
          <h3>Also for this villa in {monthName(bill.month)}</h3>
          <p>Repairs, damage and services are listed one by one in the monthly statement and are not part of the total above.</p>
          <ul>
            {bill.also.map((a) => (
              <li key={a.id}>
                <span>
                  {a.description}
                  <small>
                    {expenseTypeName(a.type)}, {stayDay(a.date)}
                  </small>
                </span>
                <b>{formatMoneyMinor(a.amountMinor, a.currency)}</b>
              </li>
            ))}
          </ul>
        </section>
      )}
      <p className="how">This amount is taken from the villa&apos;s balance with the monthly statement for {monthName(bill.month)}. You do not need to pay it separately unless the balance is below zero.</p>
    </article>
  );
}
