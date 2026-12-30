import { FigureStrip, VillaThumb, WorkCard, WorkEmpty } from "@/components/dashboard/work-page";
import { RemoveRuleButton, RuleButton } from "@/components/owner-stays/stay-forms";
import { nightsWord, ruleWords } from "@/components/owner-stays/words";
import { pickApplicablePolicy } from "@/features/owner-stays/policy";
import { listOwnerStayPolicies, listOwnerStayRequests, type OwnerStayPolicyRow } from "@/features/owner-stays/services";
import { baliDate } from "@/lib/stay-dates";
import { StaysHead, loadVillas } from "../_parts";

export const metadata = { title: "Rules for owner stays" };
export const dynamic = "force-dynamic";

export default async function OwnerStayRulesPage() {
  const [rules, requests, { villas, photos, nameOf, complexes, places, canApprove }] = await Promise.all([listOwnerStayPolicies({ status: "active" }), listOwnerStayRequests({ limit: 500 }), loadVillas()]);
  const year = Number(baliDate().slice(0, 4));
  const homes = villas.map((v) => ({ v, rule: pickApplicablePolicy(rules, v.id, v.projectId) }));
  const covered = homes.filter((h) => h.rule).length;
  const taken = (villaId: string) => requests.filter((r) => r.villaId === villaId && r.allowanceYear === year && !["rejected", "cancelled"].includes(r.status)).reduce((s, r) => s + r.allowanceNightsApplied, 0);
  const wide = (p: OwnerStayPolicyRow) => (p.villaId ? 2 : p.projectId ? 1 : 0);
  const forWhom = (p: OwnerStayPolicyRow) => (p.villaId ? `Only ${nameOf(p.villaId, p.villaCode)}` : p.projectId ? `Every villa of ${p.projectName}` : "All villas");
  const sorted = [...rules].sort((a, b) => wide(a) - wide(b) || a.policyName.localeCompare(b.policyName));

  return (
    <div className="work">
      <StaysHead on="/policies" title="Rules for owner stays" lead="How many nights an owner lives for free and what the rest costs. Signed agreements add their own rules here." actions={canApprove && <RuleButton complexes={complexes} villas={places} />} />
      {rules.length === 0 ? (
        <WorkEmpty photo="villa-courtyard" title="No rules yet">
          Start with one rule for all villas. Without it owners have no free nights, and we cannot tell them the price.
        </WorkEmpty>
      ) : (
        <>
          <FigureStrip
            lead={{ label: "Villas with a rule", value: `${covered} of ${villas.length}`, share: villas.length ? covered / villas.length : 0, sub: covered === villas.length ? "Every villa has one" : "The others have no free nights" }}
            rest={[
              { label: "Rules", value: rules.length, sub: "in use" },
              { label: `Free nights taken in ${year}`, value: villas.reduce((s, v) => s + taken(v.id), 0), sub: "in all villas" },
            ]}
          />
          <WorkCard title="The rules" count={rules.length}>
            <ul className="guide-pages">
              {sorted.map((p) => (
                <li key={p.id}>
                  <small>{p.policyName}</small>
                  <h3>{forWhom(p)}</h3>
                  <div className="text">
                    <ul className="says">
                      {ruleWords(p).map((w) => (
                        <li key={w}>{w}</li>
                      ))}
                    </ul>
                  </div>
                  {canApprove && (
                    <footer>
                      <span />
                      <span className="acts">
                        <RuleButton complexes={complexes} villas={places} rule={p} />
                        <RemoveRuleButton id={p.id} name={p.policyName} />
                      </span>
                    </footer>
                  )}
                </li>
              ))}
            </ul>
          </WorkCard>
          <WorkCard title="What each villa follows" count={villas.length}>
            <ul className="stays follows">
              {homes.map(({ v, rule }) => (
                <li key={v.id}>
                  <VillaThumb url={photos[v.id]} code={v.unitCode} />
                  <div className="who">
                    <b>{v.name ?? v.unitCode}</b>
                    <small>{v.projectName}</small>
                  </div>
                  <span className="said">{rule ? forWhom(rule) : "No rule"}</span>
                  <div className="when">
                    <b>{rule ? `${nightsWord(rule.freeNightsPerYear)} free` : "No free nights"}</b>
                    <small>{taken(v.id) > 0 ? `${taken(v.id)} taken here in ${year}` : `None taken here in ${year}`}</small>
                  </div>
                </li>
              ))}
            </ul>
          </WorkCard>
        </>
      )}
    </div>
  );
}
