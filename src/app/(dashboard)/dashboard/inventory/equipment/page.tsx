import Link from "next/link";
import { DbStatusNotice } from "@/components/admin/db-status";
import { FigureStrip, WorkCard, WorkEmpty, WorkHead } from "@/components/dashboard/work-page";
import { ComplexButtons, EquipmentList, StartListButton, VillaCount } from "@/components/procurement/equipment-client";
import { getCurrentUserContext, hasPermission, requirePermission } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { getVillaHeroUrls } from "@/features/owner-portal/get-owner-insights";
import { loadEquipment, ofProject } from "@/features/procurement/equipment";
import { equippedShare, missing, planHandOut, planPurchase } from "@/features/procurement/purchase-pure";

export const metadata = { title: "Villa equipment" };
export const dynamic = "force-dynamic";

const PATH = "/dashboard/inventory/equipment";
const sum = (n: number[]) => n.reduce((a, b) => a + b, 0);
const things = (n: number) => `${n.toLocaleString("en-GB")} ${n === 1 ? "thing" : "things"}`;

export default async function EquipmentPage({ searchParams }: { searchParams: Promise<{ villa?: string }> }) {
  await requirePermission("inventory.read");
  const { villa: villaId } = await searchParams;
  const ctx = await getCurrentUserContext();
  const can = { buy: hasPermission(ctx, "procurement.write"), count: hasPermission(ctx, "inventory.adjust"), move: hasPermission(ctx, "inventory.write") };
  const e = await loadEquipment(await requireOrgId());
  const head = (
    <WorkHead crumb={{ href: "/dashboard/inventory", label: "Stock" }} title="Villa equipment" lead="What every villa must have, what is there now, and what is still to buy." />
  );

  if (e.items.length === 0 || e.villas.length === 0) {
    return (
      <div className="work">
        {head}
        <DbStatusNotice />
        {e.villas.length === 0 ? (
          <WorkEmpty photo="villa-hillside" title="Add the villas first" actions={<Link className="btn btn-accent" href="/dashboard/villas">Villas</Link>}>
            The list is counted from the bedrooms and bathrooms of each villa.
          </WorkEmpty>
        ) : (
          <WorkEmpty photo="villa-hillside" title="Start with a ready list" actions={can.buy && can.move && <StartListButton />}>
            Bed linen, towels, hairdryers, safes, trays, fragrance, shampoo, kitchen things: 33 lines, counted for the bedrooms and bathrooms of your {e.villas.length} villas. You can change any number, add your own things and remove what you do not need.
          </WorkEmpty>
        )}
      </div>
    );
  }

  const photos = await getVillaHeroUrls(e.villas.map((v) => v.id)).catch((): Record<string, string> => ({}));
  const cellsOf = (id: string) => e.cells.filter((c) => c.villaId === id);
  const cell = new Map(e.cells.map((c) => [`${c.villaId}:${c.itemId}`, c]));
  const itemName = new Map(e.items.map((i) => [i.itemId, i]));
  const complexes = [...new Map(e.villas.map((v) => [v.projectId, v.projectName]))].map(([id, name]) => {
    const part = ofProject(e, id);
    const villas = e.villas.filter((v) => v.projectId === id);
    const stock = (itemId: string) => sum(part.store.filter((s) => s.itemId === itemId).map((s) => s.quantity));
    return {
      id,
      name,
      villas,
      stock,
      handOut: sum(planHandOut(part.cells, part.store).map((m) => m.quantity)),
      buy: sum(planPurchase(part.cells, [...part.store, ...part.storeComing.map((s) => ({ ...s, locationId: "" }))]).map((l) => l.quantity)),
    };
  });
  const gap = sum(e.cells.map(missing));
  const coming = sum(e.cells.map((c) => c.coming));
  const open = e.villas.find((v) => v.id === villaId);
  const inStore = sum(e.store.filter((s) => itemName.has(s.itemId)).map((s) => s.quantity));

  return (
    <div className="work">
      {head}
      <DbStatusNotice />
      <FigureStrip
        lead={{ label: "In place", value: `${Math.floor(equippedShare(e.cells) * 100)}%`, share: equippedShare(e.cells), sub: gap === 0 ? "Every villa has everything" : `${things(gap)} missing in ${e.villas.filter((v) => cellsOf(v.id).some((c) => missing(c) > 0)).length} villas` }}
        rest={[
          { label: "In the store", value: inStore, sub: "from this list" },
          { label: "On the way", value: coming, sub: "asked for or ordered" },
          { label: "Still to buy", value: sum(complexes.map((c) => c.buy)), sub: "not ordered yet", tone: complexes.some((c) => c.buy > 0) ? "danger" : undefined },
        ]}
      />

      {complexes.map((c) => (
        <WorkCard
          key={c.id}
          id={`c-${c.id}`}
          title={c.name}
          count={c.villas.length}
          aside={<ComplexButtons projectId={c.id} buy={can.buy ? c.buy : 0} handOut={can.move ? c.handOut : 0} />}
        >
          <ul className="eq-villas">
            {c.villas.map((v) => {
              const mine = cellsOf(v.id);
              const share = equippedShare(mine);
              const left = sum(mine.map(missing));
              const on = open?.id === v.id;
              return (
                <li key={v.id} data-on={on || undefined}>
                  <Link href={on ? PATH : `${PATH}?villa=${v.id}#villa`} scroll={!on} style={photos[v.id] ? { backgroundImage: `url(${JSON.stringify(photos[v.id])})` } : undefined}>
                    <b>{v.name ?? v.code}</b>
                    <span>
                      {v.code}, {v.bedrooms} {v.bedrooms === 1 ? "bedroom" : "bedrooms"}
                    </span>
                    <i aria-hidden>
                      <u style={{ width: `${Math.round(share * 100)}%` }} />
                    </i>
                    <small>{left === 0 ? "Fully equipped" : `${things(left)} missing`}</small>
                  </Link>
                </li>
              );
            })}
          </ul>
        </WorkCard>
      ))}

      {open && (
        <WorkCard id="villa" title={`${open.name ?? open.code}: what is there`} note="Walk through the villa and correct the numbers. Every change is kept with your name and the time." aside={<Link className="btn btn-ghost btn-sm" href={PATH} scroll={false}>Close</Link>}>
          <VillaCount
            key={open.id}
            villa={{ id: open.id, projectId: open.projectId, label: open.name ?? open.code }}
            can={can}
            rows={e.items.map((i) => {
              const x = cell.get(`${open.id}:${i.itemId}`)!;
              return { itemId: i.itemId, name: i.name, unit: i.unit, need: x.need, have: x.have, coming: x.coming };
            })}
          />
        </WorkCard>
      )}

      {complexes.map((c) => {
        const short = (itemId: string) => c.villas.some((v) => missing(cell.get(`${v.id}:${itemId}`)!) > 0);
        const gaps = e.items.filter((i) => short(i.itemId));
        const full = e.items.filter((i) => !short(i.itemId));
        const table = (items: typeof e.items) => (
          <div className="eq-scroll" tabIndex={0} role="region" aria-label={`What lies where, ${c.name}`}>
            <table className="eq-table">
              <thead>
                <tr>
                  <th scope="col">Thing</th>
                  <th scope="col">Store</th>
                  {c.villas.map((v) => (
                    <th scope="col" key={v.id}>
                      <Link href={`${PATH}?villa=${v.id}#villa`}>{v.code}</Link>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {items.map((i) => (
                  <tr key={i.itemId}>
                    <th scope="row">
                      <Link href={`/dashboard/inventory/items/${i.itemId}`}>{i.name}</Link>
                    </th>
                    <td data-tone={c.stock(i.itemId) > 0 ? "store" : "none"}>{c.stock(i.itemId)}</td>
                    {c.villas.map((v) => {
                      const x = cell.get(`${v.id}:${i.itemId}`)!;
                      const left = missing(x);
                      return (
                        <td key={v.id} data-tone={left === 0 ? "ok" : x.have > 0 ? "part" : "none"}>
                          <b>{x.have}</b> of {x.need}
                          {left > 0 && x.coming > 0 && <small>{x.coming} coming</small>}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        );
        return (
          <WorkCard key={c.id} title={complexes.length > 1 ? `What lies where, ${c.name}` : "What lies where"} note={gaps.length === 0 ? "Everything is in its place." : "How many are there of how many there should be."}>
            {gaps.length > 0 && table(gaps)}
            {full.length > 0 && (
              <details className="eq-full">
                <summary>
                  {full.length} {full.length === 1 ? "thing is" : "things are"} all there. Show them
                </summary>
                {table(full)}
              </details>
            )}
          </WorkCard>
        );
      })}

      <WorkCard id="list" title="The list" count={e.items.length} note="Counted for each villa by its bedrooms and bathrooms, two guests to a bedroom.">
        <EquipmentList canEdit={can.buy} items={e.items} />
      </WorkCard>
    </div>
  );
}
