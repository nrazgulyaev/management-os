import Link from "next/link";
import { FigureStrip, VillaThumb, WorkCard, WorkEmpty, WorkHead } from "@/components/dashboard/work-page";
import { CabinetGate } from "@/components/keystone/cabinet-gate";
import { byVillaAndMonth, CONDITION, conditionOf, monthWord, scoreOf } from "@/components/owner-intelligence/condition";
import { CheckVillasButton } from "@/components/owner-intelligence/insight-buttons";
import { requireOrgId } from "@/features/auth/require-org";
import { requireCabinetAccess } from "@/features/keystone/access";
import { listOwnerVillaHealthSnapshots } from "@/features/owner-intelligence/health-services";
import { getVillaHeroUrls } from "@/features/owner-portal/get-owner-insights";
import { listVillas } from "@/features/villas/services";

export const metadata = { title: "Villas by month" };
export const dynamic = "force-dynamic";

const MONTHS = 6;

export default async function VillaConditionPage() {
  const { allowed } = await requireCabinetAccess("owners");
  if (!allowed) return <CabinetGate cabinet="Owner insights" />;
  const [snapshots, villas] = await Promise.all([listOwnerVillaHealthSnapshots({ organizationId: await requireOrgId() }), listVillas()]);
  const records = byVillaAndMonth(snapshots);
  const photos = await getVillaHeroUrls(villas.map((v) => v.id)).catch((): Record<string, string> => ({}));
  const months = [...new Set([...records.values()].flatMap((m) => [...m.keys()]))].sort().slice(-MONTHS);
  const last = months.at(-1);
  const before = months.at(-2);
  const rows = villas.flatMap((v) => {
    const own = records.get(v.id);
    if (!own) return [];
    const score = (m?: string) => (m && own.get(m) ? scoreOf(own.get(m)!) : null);
    const now = score(last);
    const was = score(before);
    return [{ villa: v, own, now, change: now !== null && was !== null ? now - was : null }];
  });
  rows.sort((a, b) => (a.now ?? 999) - (b.now ?? 999));
  const never = villas.length - rows.length;
  const known = rows.flatMap((r) => r.now ?? []);
  const average = known.length ? Math.round(known.reduce((a, b) => a + b, 0) / known.length) : null;
  const moved = rows.filter((r) => r.change !== null).sort((a, b) => a.change! - b.change!);
  const fell = moved[0] && moved[0].change! < 0 ? moved[0] : null;
  const rose = moved.at(-1) && moved.at(-1)!.change! > 0 ? moved.at(-1)! : null;
  const name = (v: (typeof villas)[number]) => v.name ?? v.unitCode;

  return (
    <div className="work">
      <WorkHead
        crumb={{ href: "/dashboard/owner-intelligence", label: "Owner insights" }}
        title="Villas by month"
        lead="Each villa gets a score out of 100 for nights booked, reviews and repairs. Owners see the same score in their cabinet."
        actions={villas.length > 0 && <CheckVillasButton />}
      />
      {rows.length === 0 ? (
        <WorkEmpty photo="villa-hillside" title="No villa has been checked yet">
          {villas.length > 0 ? "Press “Check all villas now”. Every month adds a column here, so you see which villa gets better and which gets worse." : "Add the first villa. After that every month adds a column here."}
        </WorkEmpty>
      ) : (
        <>
          <FigureStrip
            lead={{ label: `Average score in ${monthWord(last!, true)}`, value: average ?? "No data", share: (average ?? 0) / 100, sub: `${known.length} of ${villas.length} villas checked` }}
            rest={[
              { label: "Fell the most", value: fell ? name(fell.villa) : "None", sub: fell ? `${Math.abs(fell.change!)} lower than in ${monthWord(before!, true)}` : "nothing got worse", tone: fell ? "danger" : undefined },
              { label: "Rose the most", value: rose ? name(rose.villa) : "None", sub: rose ? `${rose.change} higher than in ${monthWord(before!, true)}` : "nothing got better" },
            ]}
          />
          <WorkCard title="Score by month" count={rows.length} note={never > 0 ? `${never} ${never === 1 ? "villa has" : "villas have"} no score yet` : undefined}>
            <div className="nights-scroll" tabIndex={0} role="region" aria-label="Score by month">
              <table className="score-map">
                <thead>
                  <tr>
                    <th scope="col">Villa</th>
                    {months.map((m) => (
                      <th scope="col" key={m}>
                        {monthWord(m)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.map(({ villa, own }) => (
                    <tr key={villa.id}>
                      <th scope="row">
                        <Link href={`/dashboard/owner-intelligence/health/${villa.id}`}>
                          <VillaThumb url={photos[villa.id]} code={villa.unitCode} />
                          <span>
                            {name(villa)}
                            {villa.name && <small>{villa.unitCode}</small>}
                          </span>
                        </Link>
                      </th>
                      {months.map((m) => {
                        const s = own.get(m);
                        return (
                          <td key={m} data-score={s ? s.healthStatus : undefined} title={s ? conditionOf(s.healthStatus).words : undefined}>
                            {s ? (scoreOf(s) ?? "?") : <span className="sr-only">no score</span>}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <ul className="score-key">
              {(["excellent", "good", "watch", "attention"] as const).map((k) => (
                <li key={k} data-score={k}>
                  {CONDITION[k].words}
                </li>
              ))}
            </ul>
          </WorkCard>
        </>
      )}
    </div>
  );
}
