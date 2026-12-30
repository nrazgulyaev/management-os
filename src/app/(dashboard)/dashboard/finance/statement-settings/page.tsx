import Link from "next/link";
import { WorkCard, WorkHead } from "@/components/dashboard/work-page";
import { DeductionButton, RemoveDeduction, RemoveRules, RulesButton } from "@/components/finance/statement-rules-forms";
import { getCurrentUserContext, hasPermission } from "@/features/auth/permissions";
import { FEE_BASES, rulePart, rulesFrom, rulesInBrief } from "@/features/finance/statement-rules";
import { getStatementSettings, listAllStatementCustomDeductions, listStatementSettingsOverrides } from "@/features/finance/statement-settings";
import { listOwners } from "@/features/owners/services";
import { listProjects } from "@/features/projects/services";
import { formatMoneyMinor } from "@/lib/money";

export const metadata = { title: "Statement settings" };
export const dynamic = "force-dynamic";

export default async function StatementSettingsPage() {
  const [settings, overrides, deductions, projectRows, ownerRows, ctx] = await Promise.all([
    getStatementSettings(),
    listStatementSettingsOverrides(),
    listAllStatementCustomDeductions(),
    listProjects(),
    listOwners(),
    getCurrentUserContext(),
  ]);
  const canWrite = ctx.mode === "demo" || hasPermission(ctx, "finance.write");
  const projects = projectRows.map((p) => ({ id: p.id, name: p.name }));
  const owners = ownerRows.map((o) => ({ id: o.id, name: o.displayName }));
  const nameOf = (r: { projectId: string | null; ownerId: string | null }) =>
    r.ownerId ? (owners.find((o) => o.id === r.ownerId)?.name ?? "An owner who was removed") : r.projectId ? (projects.find((p) => p.id === r.projectId)?.name ?? "A complex that was removed") : "Everyone";
  const scopeOf = (r: { projectId: string | null; ownerId: string | null }) => (r.ownerId ? `owner:${r.ownerId}` : r.projectId ? `project:${r.projectId}` : "");

  const rules = rulesFrom(settings);
  // Statements worked out from bookings are always in rupiah.
  const currency = rules.source === "bookings" ? "IDR" : rules.currency;
  const fee = rulePart(rules.feeWay, rules.feePct, FEE_BASES[rules.feeBase].toLowerCase());
  const parts = [
    { name: "Our management fee", ...fee },
    { name: "Tax", ...rulePart(rules.taxWay, rules.taxPct, "all income") },
    { name: "Put aside for repairs", ...rulePart(rules.reserveWay, rules.reservePct, "all income") },
  ];
  const taken = [rules.costs && "costs of the villa and its part of shared costs", rules.platformFees && "platform commission, bank and card fees"].filter(Boolean);
  const has = new Set(overrides.map(scopeOf));
  const free = { projects: projects.filter((p) => !has.has(`project:${p.id}`)), owners: owners.filter((o) => !has.has(`owner:${o.id}`)) };
  const deductionProps = { projects, owners, currency, order: deductions.length };

  return (
    <div className="work">
      <WorkHead
        crumb={{ href: "/dashboard/finance", label: "Finance" }}
        title="Statement settings"
        lead="What every owner statement counts. A change works from the next statement you make."
        actions={canWrite && <RulesButton label="Change the rules" className="btn btn-primary" title="Rules for everyone" rules={rules} />}
      />

      <section className="stmt-rules" aria-label="Rules for everyone">
        <div className="from">
          <p>Income of the month</p>
          <h2>{rules.source === "bookings" ? "From bookings" : "From your records"}</h2>
          <span>
            {rules.source === "bookings" ? "Nights sold by the villa, in rupiah." : `Only the income you record in finance, in ${rules.currency}.`}{" "}
            {taken.length > 0 ? `We take off ${taken.join(", and ")}.` : "Costs and commissions are not taken off."}
          </span>
        </div>
        <dl>
          {parts.map((p) => (
            <div key={p.name}>
              <dt>{p.name}</dt>
              <dd>{p.figure}</dd>
              <span>{p.words}</span>
            </div>
          ))}
        </dl>
      </section>

      <div className="work-main even">
        <WorkCard
          title="Other rules for some"
          count={overrides.length || undefined}
          aside={canWrite && free.projects.length + free.owners.length > 0 && <RulesButton label="Add" className="btn btn-secondary btn-sm" title="Separate rules" rules={rules} free={free} />}
        >
          {overrides.length === 0 ? (
            <p className="case-none">Everyone has the same rules. Add separate ones when a complex or an owner agreed on something else.</p>
          ) : (
            <ul className="money-lines">
              {overrides.map((o) => (
                <li key={o.id}>
                  <div>
                    <b>{nameOf(o)}</b>
                    <small>{rulesInBrief(rulesFrom(o))}</small>
                  </div>
                  {canWrite && (
                    <span className="fin-two">
                      <RulesButton label="Change" className="btn btn-ghost btn-sm" title={`Rules for ${nameOf(o)}`} rules={rulesFrom(o)} scope={scopeOf(o)} />
                      <RemoveRules id={o.id} name={nameOf(o)} />
                    </span>
                  )}
                </li>
              ))}
            </ul>
          )}
        </WorkCard>
        <WorkCard title="Also taken off" count={deductions.length || undefined} aside={canWrite && <DeductionButton label="Add" className="btn btn-secondary btn-sm" {...deductionProps} />}>
          {deductions.length === 0 ? (
            <p className="case-none">Nothing else. Add a line here for a sum or a percent you take every month, for example garden care.</p>
          ) : (
            <ul className="money-lines">
              {deductions.map((d) => {
                const how = d.mode === "fixed" ? formatMoneyMinor(BigInt(d.fixedAmountMinor ?? 0), currency) : `${Number(d.pct)}% of all income`;
                return (
                  <li key={d.id} data-muted={!d.active || undefined}>
                    <div>
                      <b>{d.label}</b>
                      <small>
                        {how}, {nameOf(d) === "Everyone" ? "everyone" : nameOf(d)}
                        {d.active ? "" : ". Switched off"}
                      </small>
                    </div>
                    {canWrite && (
                      <span className="fin-two">
                        <DeductionButton
                          label="Change"
                          className="btn btn-ghost btn-sm"
                          {...deductionProps}
                          saved={{
                            id: d.id,
                            scope: scopeOf(d),
                            label: d.label,
                            mode: d.mode === "fixed" ? "fixed" : "formula",
                            pct: d.pct === null ? "" : String(Number(d.pct)),
                            amount: d.fixedAmountMinor === null ? "" : String(Number(d.fixedAmountMinor) / 100),
                            order: d.sortOrder,
                            active: d.active,
                          }}
                        />
                        <RemoveDeduction id={d.id} name={d.label} />
                      </span>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </WorkCard>
      </div>

      <p className="fin-foot">
        {canWrite ? "" : "You can look at these rules but not change them. "}What one owner agreed to is in <Link href="/dashboard/finance/owner-terms">Owner terms</Link>.
      </p>
    </div>
  );
}
