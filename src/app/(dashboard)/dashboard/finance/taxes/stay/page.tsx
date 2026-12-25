import { showDate } from "@/lib/display";
import Link from "next/link";
import { AccessForbidden } from "@/components/auth/access-forbidden";
import { Card } from "@/components/dashboard/primitives";
import { RemoveStayTaxRule, StayTaxRuleButton, StayTaxSettingsForm, StayTaxSwitchOff, StayTaxSwitchOn } from "@/components/stay-tax/stay-tax-forms";
import { getCurrentUserContext, hasPermission } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { baliDate } from "@/features/availability/villa-availability";
import { formatMinor } from "@/features/direct-booking/detail-pure";
import { listTaxRules, orgVillas, stayTaxMonth, stayTaxSettings } from "@/features/stay-tax/stay-tax";
import { BASES, CALCS, ROUNDING_RULE, monthRange, type TaxRule } from "@/features/stay-tax/stay-tax-pure";
import { getWorkTools } from "@/features/workspace/tools";
import { minorToDecimal } from "@/lib/development/construction-money/cost-control-pure";
import { safeQuery } from "@/lib/development/safe-query";

export const metadata = { title: "Stay taxes" };
export const dynamic = "force-dynamic";

const ONLY = "This is a calculation and an export only. It does not change booking totals, what guests pay or owner statements.";

function ruleText(r: TaxRule): string {
  const rate = r.calc === "percent" ? `${r.percent}% of the ${BASES[r.base].replace("Price", "price")}` : `${formatMinor(r.amountMinor ?? 0n, r.currency)} · ${CALCS[r.calc].replace("Fixed amount ", "")}`;
  const dates = r.validTo ? `check-in ${r.validFrom} to ${r.validTo}` : `check-in from ${r.validFrom}`;
  return `${rate} · ${r.included ? "inside the price" : "on top"} · ${dates} · ${r.villaIds ? `${r.villaIds.length} villas` : "all villas"}`;
}

export default async function StayTaxPage({ searchParams }: { searchParams: Promise<{ month?: string }> }) {
  const ctx = await getCurrentUserContext();
  if (!hasPermission(ctx, "finance.read")) return <AccessForbidden backHref="/dashboard" backLabel="Back to dashboard" />;
  const organizationId = await requireOrgId();
  const on = (await getWorkTools(organizationId)).stayTax;
  const today = baliDate();
  const sp = await searchParams;
  const month = sp.month && monthRange(sp.month) ? sp.month : today.slice(0, 7);

  const header = (
    <div className="page-header">
      <div className="left">
        <div className="crumb">
          <Link href="/dashboard/finance">Finance</Link> / <Link href="/dashboard/finance/taxes">Taxes</Link> / <span>Stay taxes</span>
        </div>
        <h1>Stay taxes</h1>
        <p className="text-[13px] text-ink-3 mt-2 max-w-[680px]">{ONLY}</p>
      </div>
    </div>
  );

  if (!on) {
    return (
      <div className="flex flex-col gap-6">
        {header}
        <Card padding="default">
          <div className="flex flex-col gap-3 text-[14px]">
            <h2 className="text-[16px] font-medium m-0">Prepared, and switched off</h2>
            <p className="m-0 text-ink-2 max-w-[640px]">
              Local taxes on a stay and guest registration are ready to use but not on. We do not know which taxes, rates or records apply to your company, so nothing is filled in. Ask your tax adviser or lawyer first: who pays the accommodation tax, on what amount, at what rate, what the booking platforms already collect, and which guest details you must keep and report.
            </p>
            {hasPermission(ctx, "finance.close_period") ? (
              <StayTaxSwitchOn today={today} />
            ) : (
              <p className="m-0 text-ink-2">A director or finance manager can switch it on.</p>
            )}
          </div>
        </Card>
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

  return (
    <div className="flex flex-col gap-6">
      {header}
      <p className="m-0 text-[13px] text-ink-2">
        Rules confirmed by {settings.confirmedByName ?? "an adviser"}
        {settings.confirmedOn ? ` on ${showDate(settings.confirmedOn)}` : ""}.{" "}
        <Link href="/dashboard/front-office/registration" className="text-accent underline">
          Guest registration
        </Link>
      </p>

      <Card padding="default">
        <section aria-label="Taxes you set up" className="flex flex-col gap-2 text-[13px]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-[16px] font-medium m-0">Taxes you set up</h2>
            {canWrite && <StayTaxRuleButton villas={villas} />}
          </div>
          {rules === null ? (
            <p role="alert" className="m-0 text-danger">The taxes could not be loaded. Reload the page.</p>
          ) : rules.length === 0 ? (
            <p className="m-0 text-ink-2">No taxes set up, so nothing is calculated. Add the ones your adviser named.</p>
          ) : (
            <ul className="m-0 p-0 list-none">
              {rules.map((r) => (
                <li key={r.id} className="py-2 border-t border-line-soft flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-medium text-ink break-words">{r.name}</div>
                    <div className="text-ink-2 break-words">{ruleText(r)}</div>
                  </div>
                  {canWrite && (
                    <div className="flex flex-wrap gap-1">
                      <StayTaxRuleButton
                        villas={villas}
                        rule={{
                          id: r.id,
                          name: r.name,
                          calc: r.calc,
                          percent: r.percent ?? "",
                          amount: r.amountMinor === null ? "" : minorToDecimal(r.amountMinor),
                          currency: (r.currency as "IDR" | "USD" | null) ?? "",
                          base: r.base,
                          included: r.included ? "yes" : "no",
                          countChildren: r.countChildren,
                          validFrom: r.validFrom,
                          validTo: r.validTo ?? "",
                          villaIds: r.villaIds ?? [],
                        }}
                      />
                      <RemoveStayTaxRule id={r.id} />
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>
      </Card>

      <Card padding="default">
        <section aria-label="Month report" className="flex flex-col gap-3 text-[13px]">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <form className="flex flex-wrap items-end gap-2" method="get">
              <label className="flex flex-col gap-1">
                Month, by {settings.periodBy === "check_in" ? "check-in" : "check-out"} date
                <input type="month" name="month" defaultValue={month} className="min-h-[44px] rounded-md border border-line-soft bg-surface px-3 text-sm" />
              </label>
              <button type="submit" className="btn btn-secondary btn-sm min-h-[44px]">Show</button>
            </form>
            {report && report.villas.length > 0 && (
              <div className="flex flex-wrap gap-2">
                <a className="btn btn-secondary btn-sm min-h-[44px] inline-flex items-center" href={`/dashboard/finance/taxes/stay/export?month=${month}`} download>
                  CSV by villa
                </a>
                <a className="btn btn-secondary btn-sm min-h-[44px] inline-flex items-center" href={`/dashboard/finance/taxes/stay/export?month=${month}&detail=booking`} download>
                  CSV by booking
                </a>
              </div>
            )}
          </div>

          {report === null ? (
            <p role="alert" className="m-0 text-danger">The report could not be calculated. Reload the page.</p>
          ) : report.villas.length === 0 ? (
            <p className="m-0 text-ink-2">No confirmed stays with a price in this month.</p>
          ) : (
            <>
              {report.totals.length > 0 && (
                <ul className="m-0 p-0 list-none flex flex-wrap gap-3">
                  {report.totals.map((t) => (
                    <li key={`${t.name}${t.currency}`} className="rounded-md border border-line-soft px-3 py-2">
                      <div className="text-ink-2 break-words">{t.name} · {t.included ? "inside the price" : "on top"}</div>
                      <div className="font-mono text-ink">{formatMinor(t.taxMinor, t.currency)}</div>
                    </li>
                  ))}
                </ul>
              )}
              <ul className="m-0 p-0 list-none">
                {report.villas.map((v) => (
                  <li key={`${v.villaName}${v.currency}`} className="py-3 border-t border-line-soft">
                    <div className="flex flex-wrap justify-between gap-x-4">
                      <span className="font-medium text-ink">{v.villaName}</span>
                      <span className="text-ink-2">{v.stays} stays · {v.nights} nights</span>
                    </div>
                    <div className="mt-1 flex flex-wrap justify-between gap-x-4 text-ink-2">
                      <span>Price of the stays</span>
                      <span className="font-mono">{formatMinor(v.priceMinor, v.currency)}</span>
                    </div>
                    {v.cleaningMinor > 0n && (
                      <div className="flex flex-wrap justify-between gap-x-4 text-ink-2">
                        <span>Cleaning fees</span>
                        <span className="font-mono">{formatMinor(v.cleaningMinor, v.currency)}</span>
                      </div>
                    )}
                    {v.taxes.map((t) => (
                      <div key={t.ruleId} className="flex flex-wrap justify-between gap-x-4 text-ink">
                        <span className="break-words min-w-0">
                          {t.name}
                          {t.baseMinor !== null ? ` on ${formatMinor(t.baseMinor, v.currency)}` : ""}
                        </span>
                        <span className="font-mono">{formatMinor(t.taxMinor, v.currency)}</span>
                      </div>
                    ))}
                  </li>
                ))}
              </ul>
            </>
          )}

          {report && report.problems.length > 0 && (
            <details>
              <summary className="min-h-[44px] flex items-center cursor-pointer text-warn">{report.problems.length} things were not counted</summary>
              <ul className="m-0 pl-4">
                {report.problems.slice(0, 100).map((p, i) => (
                  <li key={i} className="break-words">{p.bookingCode}: {p.text}</li>
                ))}
              </ul>
            </details>
          )}
          <p className="m-0 text-ink-tertiary">
            {ROUNDING_RULE} The price is the price on the booking as recorded; a price from a booking platform may already contain its fees or taxes. Charges added to a booking later are not included. Cancelled and unconfirmed bookings are left out.
          </p>
        </section>
      </Card>

      {canWrite && (
        <Card padding="default">
          <section aria-label="Settings" className="flex flex-col gap-3">
            <h2 className="text-[16px] font-medium m-0">Settings</h2>
            <StayTaxSettingsForm periodBy={settings.periodBy} requiredFields={settings.requiredFields} />
          </section>
        </Card>
      )}
      {hasPermission(ctx, "finance.close_period") && <StayTaxSwitchOff />}
    </div>
  );
}
