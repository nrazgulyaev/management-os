import { CreateRuleSetForm } from "@/components/dynamic-pricing/create-rule-set-form";
import { WorkCard, WorkHead } from "@/components/dashboard/work-page";
import { rulePlaces } from "@/features/dynamic-pricing/rule-places";
import { listVillas } from "@/features/villas/services";

export const metadata = { title: "New price rules" };
export const dynamic = "force-dynamic";

export default async function NewRuleSetPage({ searchParams }: { searchParams: Promise<{ villa?: string }> }) {
  const { villa } = await searchParams;
  const villas = await listVillas().catch(() => []);
  const from = villas.find((v) => v.id === villa && v.status !== "archived");
  return (
    <div className="work">
      <WorkHead crumb={{ href: "/dashboard/pricing/rule-sets", label: "Price rules" }} title="New price rules" lead="Set the base price first. Weekends, busy weeks, last days and each booking platform are added on the next page." />
      <div className="case-cols">
        <WorkCard title="Base price">
          <div className="page-form">
            <CreateRuleSetForm {...rulePlaces(villas)} start={from && { villaId: from.id, base: from.currentNightlyRateUsd || null }} />
          </div>
        </WorkCard>
        <aside className="case-side">
          <section>
            <h2>Which rules win</h2>
            <b>The closest ones</b>
            <p>A villa&apos;s own rules come first, then its project&apos;s, then the ones for all villas.</p>
          </section>
          <section>
            <h2>Limits</h2>
            <b>Lowest and highest price</b>
            <p>Whatever the rules add up to, a night never costs less or more than this.</p>
          </section>
        </aside>
      </div>
    </div>
  );
}
