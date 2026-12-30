import Link from "next/link";
import { DbStatusNotice } from "@/components/admin/db-status";
import { FigureStrip, StateDot, WorkEmpty, WorkHead, WorkLinks } from "@/components/dashboard/work-page";
import { AddRuleButton, EndRuleButton, Npwp, OwnerTermsButton } from "@/components/finance/owner-terms-forms";
import { hasPermission, getCurrentUserContext } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { addMonths, monthName } from "@/features/finance/month-pure";
import { getStatementSettings } from "@/features/finance/statement-settings";
import { getVillaHeroUrls } from "@/features/owner-portal/get-owner-insights";
import { HOLDINGS, ORIGINS, RULE_BASES, adviserQuestions, missingTerms, rulesOf } from "@/features/owner-taxes/pure";
import { ownersWithTerms, type OwnerWithTerms } from "@/features/owner-taxes/queries";
import { showDate } from "@/lib/display";
import { baliDate } from "@/lib/stay-dates";

export const metadata = { title: "Owner schemes" };
export const dynamic = "force-dynamic";

function Scheme({ o, photo, today, canEdit }: { o: OwnerWithTerms; photo?: string; today: string; canEdit: boolean }) {
  const t = o.terms;
  const month = today.slice(0, 7);
  const missing = missingTerms(t);
  const rules = o.rules.filter((r) => !r.toMonth || r.toMonth.slice(0, 7) >= month);
  const answers = [
    ["Owner", t.origin && `${ORIGINS[t.origin]}${t.origin === "foreign" && t.taxResident !== null ? `, ${t.taxResident ? "tax resident" : "not a tax resident"}` : ""}`],
    ["Holds the villa", t.holding && `${HOLDINGS[t.holding]}${t.companyName ? `: ${t.companyName}` : ""}`],
    ["NPWP", t.hasNpwp === null ? null : !t.hasNpwp ? "Does not have one" : t.npwpLast4 ? canEdit ? <Npwp ownerId={o.id} last4={t.npwpLast4} /> : `…${t.npwpLast4}` : "Has one, number not entered"],
    ["Tax on their income", t.taxPaidBy && (t.taxPaidBy === "company" ? "We hold it back and pay" : `The owner pays${t.selfPayConfirmedOn ? `, confirmed ${showDate(t.selfPayConfirmedOn)}: ${t.selfPayProof}` : ""}`)],
  ] as const;
  return (
    <li className="stay-panel" id={o.id}>
      <div className="shot" style={photo ? { backgroundImage: `url(${JSON.stringify(photo)})` } : undefined}>
        <span className="glass">
          <b>{o.villas.length === 0 ? "No villa" : o.villas.slice(0, 3).join(", ")}</b>
          {o.villas.length > 3 && `and ${o.villas.length - 3} more`}
        </span>
      </div>
      <div className="body">
        <div className="top">
          <div className="who">
            <h3>
              <Link href={`/dashboard/owners/${o.id}`}>{o.name}</Link>
            </h3>
            <p>
              {missing.length > 0 ? (
                <StateDot tone="danger">Ask about: {missing.join(", ")}</StateDot>
              ) : t.confirmedOn ? (
                <StateDot tone="ok">
                  Confirmed by {t.confirmedByName}, {showDate(t.confirmedOn)}
                </StateDot>
              ) : (
                <StateDot tone="warn">Complete, not confirmed by a tax adviser</StateDot>
              )}
            </p>
          </div>
          {canEdit && (
            <div className="acts">
              <OwnerTermsButton ownerId={o.id} name={o.name} terms={t} today={today} label={missing.length ? "Fill in" : "Edit"} className={missing.length ? "btn btn-primary" : "btn btn-secondary"} />
              <AddRuleButton ownerId={o.id} name={o.name} paidBy={t.taxPaidBy ?? "company"} month={addMonths(month, -1)} />
            </div>
          )}
        </div>
        <dl className="fin-answers">
          {answers.map(([k, v]) => (
            <div key={k} data-open={v ? undefined : ""}>
              <dt>{k}</dt>
              <dd>{v || "Not known yet"}</dd>
            </div>
          ))}
        </dl>
        {rules.length > 0 && (
          <ul className="fin-rules">
            {rules.map((r) => (
              <li key={r.id}>
                <b>{r.percent}%</b>
                <span>
                  {r.name}
                  <small>
                    {RULE_BASES[r.base].toLowerCase()}, {r.paidBy === "company" ? "we pay" : "the owner pays"}
                    {r.dueDay ? `, by day ${r.dueDay} of the next month` : ""}
                    {rulesOf([r], month).length === 0 ? `, from ${monthName(r.fromMonth)}` : ""}
                  </small>
                </span>
                {canEdit && <EndRuleButton id={r.id} />}
              </li>
            ))}
          </ul>
        )}
        {t.notes && <p className="stay-say">{t.notes}</p>}
        {!t.confirmedOn && (
          <details className="fin-ask">
            <summary>What to ask the tax adviser</summary>
            <ul>
              {adviserQuestions(t).map((q) => (
                <li key={q}>{q}</li>
              ))}
            </ul>
          </details>
        )}
      </div>
    </li>
  );
}

export default async function OwnerTermsPage() {
  const organizationId = await requireOrgId();
  const [owners, ctx, settings] = await Promise.all([ownersWithTerms(organizationId), getCurrentUserContext(), getStatementSettings()]);
  const today = baliDate();
  const photos = await getVillaHeroUrls(owners.flatMap((o) => (o.villaId ? [o.villaId] : []))).catch((): Record<string, string> => ({}));
  const complete = owners.filter((o) => missingTerms(o.terms).length === 0);
  const count = (is: (o: OwnerWithTerms) => boolean) => owners.filter(is).length;
  const noNpwp = count((o) => o.terms.hasNpwp === false);
  const unconfirmed = count((o) => !o.terms.confirmedOn);
  // The ones with open questions come first.
  const sorted = [...owners].sort((a, b) => missingTerms(b.terms).length - missingTerms(a.terms).length);

  return (
    <div className="work">
      <WorkHead
        crumb={{ href: "/dashboard/finance", label: "Finance" }}
        title="Owner schemes"
        lead="Who each owner is for the tax office, how they hold the villa and who pays the tax. No rate is set until you add it."
      />
      <DbStatusNotice />
      {owners.length === 0 ? (
        <WorkEmpty
          photo="villa-courtyard"
          title="No owners yet"
          actions={
            <Link href="/dashboard/owners/new" className="btn btn-primary">
              Add an owner
            </Link>
          }
        >
          Once an owner is added, their scheme goes here: local or foreigner, in their own name or through a company, with an NPWP or without.
        </WorkEmpty>
      ) : (
        <>
          <FigureStrip
            lead={{ label: "Schemes filled in", value: `${complete.length} of ${owners.length}`, share: complete.length / owners.length }}
            rest={[
              { label: "Foreigners", value: count((o) => o.terms.origin === "foreign"), sub: `${count((o) => o.terms.origin === "local")} Indonesian` },
              { label: "Through a company", value: count((o) => o.terms.holding !== null && o.terms.holding !== "personal"), sub: `${count((o) => o.terms.holding === "personal")} in their own name` },
              { label: "Without an NPWP", value: noNpwp, sub: `${count((o) => o.terms.hasNpwp === true)} have one`, tone: noNpwp ? "danger" : undefined },
              { label: "To confirm", value: unconfirmed, sub: "with a tax adviser", tone: unconfirmed ? "danger" : undefined },
            ]}
          />
          {settings.taxMode === "formula" && settings.taxPct > 0 && (
            <section className="fin-notice">
              <p>
                Every statement already takes <b>{settings.taxPct}%</b> of income as “{settings.taxLabel}”. Taxes you add below come on top of it. If your adviser says it should not be there, turn it off in{" "}
                <Link href="/dashboard/finance/statement-settings">Statement settings</Link>.
              </p>
            </section>
          )}
          <ul className="stay-panels">
            {sorted.map((o) => (
              <Scheme key={o.id} o={o} photo={o.villaId ? photos[o.villaId] : undefined} today={today} canEdit={hasPermission(ctx, "finance.write")} />
            ))}
          </ul>
        </>
      )}
      <WorkLinks
        label="More about owners"
        links={[
          { href: "/dashboard/finance/taxes", label: "Taxes" },
          { href: "/dashboard/finance/split", label: "Owners and us" },
          { href: "/dashboard/owners", label: "All owners" },
        ]}
      />
    </div>
  );
}
