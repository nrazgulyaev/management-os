import Link from "next/link";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { AccessForbidden } from "@/components/auth/access-forbidden";
import { FigureStrip, WorkCard, WorkEmpty, WorkHead, WorkLinks } from "@/components/dashboard/work-page";
import { RemoveStayTaxRule, StayTaxRuleButton, StayTaxSettingsButton, StayTaxSwitchOff, StayTaxSwitchOn } from "@/components/stay-tax/stay-tax-forms";
import { getCurrentUserContext, hasPermission } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { listTaxRules, orgVillas, stayTaxMonth, stayTaxSettings } from "@/features/stay-tax/stay-tax";
import { BASES, CALCS, ROUNDING_RULE, monthRange, type TaxRule } from "@/features/stay-tax/stay-tax-pure";
import { getWorkTools } from "@/features/workspace/tools";
import { minorToDecimal } from "@/lib/development/construction-money/cost-control-pure";
import { safeQuery } from "@/lib/development/safe-query";
import { showDate } from "@/lib/display";
import { formatMoneyMinor } from "@/lib/money";
import { addMonths, monthName } from "@/features/finance/month-pure";
import { baliDate } from "@/lib/stay-dates";

export const metadata = { title: "Stay taxes" };
export const dynamic = "force-dynamic";

const PATH = "/dashboard/finance/taxes/stay";
const ONLY = "Works out the local taxes on stays and gives you a file for your accountant. It does not change what guests pay, bookings or owner statements.";

const money = (minor: bigint, currency: string) => formatMoneyMinor(minor, currency);

function ruleText(r: TaxRule): string {
  const what = r.calc === "percent" ? `Of the ${BASES[r.base].replace("Price", "price")}` : CALCS[r.calc].replace("Fixed amount per", "Per");
  const when = r.validTo ? `check-ins ${showDate(r.validFrom)} to ${showDate(r.validTo)}` : `check-ins from ${showDate(r.validFrom)}`;
  const where = r.villaIds ? (r.villaIds.length === 1 ? "one villa" : `${r.villaIds.length} villas`) : "all villas";
  return `${what}, ${r.included ? "inside the price" : "on top of the price"}, ${when}, ${where}`;
}

export default async function StayTaxPage({ searchParams }: { searchParams: Promise<{ month?: string }> }) {
  const ctx = await getCurrentUserContext();
  if (!hasPermission(ctx, "finance.read")) return <AccessForbidden backHref="/dashboard" backLabel="Back to dashboard" />;
  const organizationId = await requireOrgId();
  const on = (await getWorkTools(organizationId)).stayTax;
  const today = baliDate();
  const sp = await searchParams;
  const month = sp.month && monthRange(sp.month) ? sp.month : today.slice(0, 7);
  const crumb = { href: "/dashboard/finance/taxes", label: "Taxes" };
  const canSwitch = hasPermission(ctx, "finance.close_period");

  if (!on) {
    return (
      <div className="work">
        <WorkHead crumb={crumb} title="Stay taxes" lead={ONLY} />
        <WorkEmpty photo="villa-courtyard" title="Ask your tax adviser first" actions={canSwitch && <StayTaxSwitchOn today={today} />}>
          We do not know which local taxes apply to your company, so this is switched off and nothing is filled in. Find out who pays the tax on stays, on what sum and at what rate, what the booking platforms already collect, and
          which guest details you have to keep.{canSwitch ? "" : " A director or finance manager can switch it on."}
        </WorkEmpty>
      </div>
    );
  }

  const [report, rules, villas, settings] = await Promise.all([
    safeQuery("stayTax.month", stayTaxMonth(organizationId, month), null, 8000),
    safeQuery("stayTax.rules", listTaxRules(organizationId), null, 8000),
    safeQuery("stayTax.villas", orgVillas(organizationId), [], 8000),
    stayTaxSettings(organizationId),
  ]);
  const canWrite = hasPermission(ctx, "finance.write");
  const nights = report?.villas.reduce((n, v) => n + v.nights, 0) ?? 0;
  const stays = report?.villas.reduce((n, v) => n + v.stays, 0) ?? 0;
  const [first, ...others] = [...(report?.totals ?? [])].sort((a, b) => (a.taxMinor < b.taxMinor ? 1 : -1));
  const step = (n: number) => `${PATH}?month=${addMonths(month, n)}`;

  return (
    <div className="work">
      <WorkHead
        crumb={crumb}
        title="Stay taxes"
        lead={ONLY}
        actions={
          canWrite && (
            <>
              <StayTaxSettingsButton periodBy={settings.periodBy} requiredFields={settings.requiredFields} />
              <StayTaxRuleButton villas={villas} />
            </>
          )
        }
      />

      <WorkCard title="Taxes you set up" note={`Confirmed by ${settings.confirmedByName ?? "your adviser"}${settings.confirmedOn ? ` on ${showDate(settings.confirmedOn)}` : ""}`}>
        {rules === null ? (
          <p className="fin-problem" role="alert">
            The taxes could not be loaded. Reload the page.
          </p>
        ) : rules.length === 0 ? (
          <p className="case-none">No taxes yet, so nothing is worked out. Add the ones your adviser named.</p>
        ) : (
          <ul className="fin-rules tax-rules">
            {rules.map((r) => (
              <li key={r.id}>
                <b>{r.calc === "percent" ? `${Number(r.percent)}%` : money(r.amountMinor ?? 0n, r.currency ?? "IDR")}</b>
                <span>
                  {r.name}
                  <small>{ruleText(r)}</small>
                </span>
                {canWrite && (
                  <span className="fin-two">
                    <StayTaxRuleButton
                      villas={villas}
                      rule={{
                        id: r.id,
                        name: r.name,
                        calc: r.calc,
                        percent: r.percent ?? "",
                        amount: r.amountMinor === null ? "" : minorToDecimal(r.amountMinor),
                        currency: (r.currency as "IDR" | "USD" | null) ?? "IDR",
                        base: r.base,
                        included: r.included ? "yes" : "no",
                        countChildren: r.countChildren,
                        validFrom: r.validFrom,
                        validTo: r.validTo ?? "",
                        villaIds: r.villaIds ?? [],
                      }}
                    />
                    <RemoveStayTaxRule id={r.id} name={r.name} />
                  </span>
                )}
              </li>
            ))}
          </ul>
        )}
      </WorkCard>

      <div className="work-tools">
        <nav className="work-step fin-step" aria-label="Month">
          <Link href={step(-1)} scroll={false} aria-label="Month before">
            <ChevronLeft width={20} height={20} aria-hidden />
          </Link>
          <span>{monthName(month)}</span>
          <Link href={step(1)} scroll={false} aria-label="Month after">
            <ChevronRight width={20} height={20} aria-hidden />
          </Link>
        </nav>
        {report && report.villas.length > 0 && (
          <span className="fin-two">
            <a className="btn btn-secondary btn-sm" href={`${PATH}/export?month=${month}`} download>
              Download by villa
            </a>
            <a className="btn btn-secondary btn-sm" href={`${PATH}/export?month=${month}&detail=booking`} download>
              Download by booking
            </a>
          </span>
        )}
      </div>

      {report === null ? (
        <p className="fin-problem" role="alert">
          The month could not be worked out. Reload the page.
        </p>
      ) : report.villas.length === 0 ? (
        <WorkCard title={monthName(month)}>
          <p className="case-none">No confirmed stays with a price and a {settings.periodBy === "check_in" ? "check-in" : "check-out"} in this month.</p>
        </WorkCard>
      ) : (
        <>
          <FigureStrip
            lead={
              first
                ? { label: first.name, value: formatMoneyMinor(first.taxMinor, first.currency, { compact: true }), sub: first.included ? "Inside the price of the stays" : "On top of the price" }
                : { label: "Stays", value: stays, sub: "No tax applies to them" }
            }
            rest={[
              ...others.slice(0, 2).map((t) => ({ label: t.name, value: formatMoneyMinor(t.taxMinor, t.currency, { compact: true }), sub: t.included ? "Inside the price" : "On top of the price" })),
              ...(first ? [{ label: "Stays", value: stays, sub: `By ${settings.periodBy === "check_in" ? "check-in" : "check-out"} date` }] : []),
              { label: "Nights", value: nights },
            ]}
          />
          <WorkCard title="By villa" count={report.villas.length}>
            <ul className="stays tax-villas">
              {report.villas.map((v) => (
                <li key={`${v.villaName}${v.currency}`}>
                  <div className="who">
                    <b>{v.villaName}</b>
                    <small>
                      {v.stays === 1 ? "1 stay" : `${v.stays} stays`}, {v.nights === 1 ? "1 night" : `${v.nights} nights`}
                    </small>
                  </div>
                  <dl>
                    <div>
                      <dt>Price of the stays</dt>
                      <dd>{money(v.priceMinor, v.currency)}</dd>
                    </div>
                    {v.cleaningMinor > 0n && (
                      <div>
                        <dt>Cleaning fees</dt>
                        <dd>{money(v.cleaningMinor, v.currency)}</dd>
                      </div>
                    )}
                    {v.taxes.map((t) => (
                      <div key={t.ruleId} data-tax>
                        <dt>
                          {t.name}
                          {t.baseMinor !== null && ` on ${money(t.baseMinor, v.currency)}`}
                        </dt>
                        <dd>{money(t.taxMinor, v.currency)}</dd>
                      </div>
                    ))}
                  </dl>
                </li>
              ))}
            </ul>
          </WorkCard>
        </>
      )}

      {report && report.problems.length > 0 && (
        <details className="work-group">
          <summary>
            Not counted <span>{report.problems.length}</span>
          </summary>
          <ul className="money-lines">
            {report.problems.slice(0, 100).map((p, i) => (
              <li key={i}>
                <div>
                  <b>{p.bookingCode}</b>
                  <small>{p.text}</small>
                </div>
              </li>
            ))}
          </ul>
        </details>
      )}

      <p className="fin-foot">
        {ROUNDING_RULE} The price is the one recorded on the booking; from a booking platform it may already contain its fees or taxes. Charges added to a booking later, cancelled and unconfirmed bookings are left out.
      </p>
      <WorkLinks label="Related pages" links={[{ href: "/dashboard/front-office/registration", label: "Guest registration" }]} />
      {canSwitch && (
        <p className="fin-foot">
          <StayTaxSwitchOff />
        </p>
      )}
    </div>
  );
}
