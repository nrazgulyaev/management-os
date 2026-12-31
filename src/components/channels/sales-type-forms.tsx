"use client";

import { ActButton, FormButton, Row } from "@/components/finance/finance-form";
import { archiveSalesTypeAction, createSalesTypeAction, editSalesTypeAction } from "@/features/sales-types/actions";

export interface TypeVillaOption {
  id: string;
  code: string;
  bedrooms: number;
  projectId: string;
  projectName: string;
}
export interface TypePoolOption {
  id: string;
  name: string;
  projectName: string;
  villaIds: string[];
}

interface Values {
  name: string;
  /** A pool's id, or "list:<project>" for villas chosen by hand. */
  source: string;
  villaIds: string[];
  leadVillaId: string;
  settleDays: string;
}

function Fields({ v, set, choices, picks, busy }: { v: Values; set: (part: Partial<Values>) => void; choices: TypeVillaOption[]; picks: boolean; busy: Record<string, string> }) {
  const inType = picks ? choices.filter((c) => v.villaIds.includes(c.id)) : choices;
  return (
    <>
      {picks && (
        <fieldset className="fin-choice pool-pick">
          <legend>Villas</legend>
          <div>
            {choices.map((c) => (
              <label key={c.id}>
                <input
                  type="checkbox"
                  checked={v.villaIds.includes(c.id)}
                  disabled={Boolean(busy[c.id])}
                  onChange={(e) => {
                    const villaIds = e.target.checked ? [...v.villaIds, c.id] : v.villaIds.filter((id) => id !== c.id);
                    set({ villaIds, leadVillaId: villaIds.includes(v.leadVillaId) ? v.leadVillaId : (villaIds[0] ?? "") });
                  }}
                />
                <b>{c.code}</b> {busy[c.id] ? `in ${busy[c.id]}` : c.bedrooms > 0 ? `${c.bedrooms} ${c.bedrooms === 1 ? "bedroom" : "bedrooms"}` : ""}
              </label>
            ))}
          </div>
        </fieldset>
      )}
      <Row label="Main villa" hint="Its prices, text and photos are used for the whole type.">
        <select value={v.leadVillaId} onChange={(e) => set({ leadVillaId: e.target.value })} required>
          <option value="" disabled>
            Choose a villa
          </option>
          {inType.map((c) => (
            <option key={c.id} value={c.id}>
              {c.code}
            </option>
          ))}
        </select>
      </Row>
      <Row label="Villa is final, days before arrival" hint="Until then the system may give the guest another villa of the type to fit one more booking. The guest sees the villa from that day.">
        <input value={v.settleDays} inputMode="numeric" onChange={(e) => set({ settleDays: e.target.value })} required />
      </Row>
    </>
  );
}

export function CreateTypeButton({
  label,
  className,
  villas,
  pools,
  busy,
  start,
}: {
  label: string;
  className?: string;
  villas: TypeVillaOption[];
  /** Pools that are not sold as a type yet. */
  pools: TypePoolOption[];
  busy: Record<string, string>;
  start?: { poolId: string };
}) {
  const projects = [...new Map(villas.map((v) => [v.projectId, v.projectName]))];
  const from = (source: string) => {
    const pool = pools.find((p) => p.id === source);
    return { source, name: pool?.name ?? "", villaIds: [] as string[], leadVillaId: pool?.villaIds[0] ?? "" };
  };
  const first = start?.poolId ?? pools[0]?.id ?? `list:${projects[0]?.[0] ?? ""}`;
  return (
    <FormButton
      label={label}
      className={className}
      size="lg"
      title="Sell villas as one type"
      description="Platforms will show one listing and how many villas are free. Bookings you already have stay in their villas."
      submit="Create type"
      initial={{ ...from(first), settleDays: "3" } as Values}
      save={(v) => createSalesTypeAction({ name: v.name, poolId: v.source.startsWith("list:") ? null : v.source, villaIds: v.villaIds, leadVillaId: v.leadVillaId, settleDays: v.settleDays })}
    >
      {(v, set) => {
        const pool = pools.find((p) => p.id === v.source);
        return (
          <>
            <Row label="Which villas">
              <select value={v.source} onChange={(e) => set(from(e.target.value))}>
                {pools.map((p) => (
                  <option key={p.id} value={p.id}>
                    Rental pool: {p.name}, {p.projectName}
                  </option>
                ))}
                {projects.map(([id, name]) => (
                  <option key={id} value={`list:${id}`}>
                    Chosen by hand, {name}
                  </option>
                ))}
              </select>
            </Row>
            <Row label="Name" hint="Your team sees it, and the guest until the villa is final.">
              <input value={v.name} maxLength={80} placeholder="2-bedroom villa" onChange={(e) => set({ name: e.target.value })} required />
            </Row>
            <Fields v={v} set={set} busy={busy} picks={!pool} choices={pool ? villas.filter((x) => pool.villaIds.includes(x.id)) : villas.filter((x) => v.source === `list:${x.projectId}`)} />
          </>
        );
      }}
    </FormButton>
  );
}

export function EditTypeButton({ id, fromPool, start, choices, busy }: { id: string; fromPool: boolean; start: { name: string; villaIds: string[]; leadVillaId: string; settleDays: number }; choices: TypeVillaOption[]; busy: Record<string, string> }) {
  return (
    <FormButton
      label="Edit"
      className="btn btn-secondary"
      size="lg"
      title={start.name}
      description={fromPool ? "The villas come from the rental pool. Change them there." : "A villa you take out keeps the bookings it has."}
      submit="Save"
      initial={{ ...start, source: "", settleDays: String(start.settleDays) } as Values}
      save={(v) => editSalesTypeAction({ id, name: v.name, villaIds: v.villaIds, leadVillaId: v.leadVillaId, settleDays: v.settleDays })}
    >
      {(v, set) => (
        <>
          <Row label="Name" wide>
            <input value={v.name} maxLength={80} onChange={(e) => set({ name: e.target.value })} required />
          </Row>
          <Fields v={v} set={set} busy={busy} picks={!fromPool} choices={choices} />
        </>
      )}
    </FormButton>
  );
}

export function EndTypeButton({ id, name }: { id: string; name: string }) {
  return <ActButton label="Stop using this type" className="btn btn-ghost" sure={`Stop selling ${name} as one type? Bookings stay in the villas they have.`} act={() => archiveSalesTypeAction(id)} />;
}
