"use client";

import * as React from "react";
import { ActButton, Choice, FormButton, Problem, Row, useSave } from "@/components/finance/finance-form";
import { EXPENSE_TYPES } from "@/features/expenses/expense-types";
import { monthName } from "@/features/finance/month-pure";
import {
  addCorrectionAction, addLaundryAction, addMeterAction, addStaffItemsAction, cancelBillsAction, chargeVillaAction, issueBillsAction, removeCorrectionAction, removeItemAction, removeLaundryAction,
  saveItemAction, savePriceAction, saveReadingsAction, saveRulesAction, saveVillaDatesAction, setUpServiceChargeAction, type ItemInput,
} from "@/features/service-charge/actions";
import { CHARGE, PRICED, SERVES, SPLIT, UTILITY, type ItemCharge, type ItemSource, type PricedSource, type Serves, type Split, type Utility } from "@/features/service-charge/kinds";

type Option = { id: string; label: string };
const Options = ({ list }: { list: Option[] }) => list.map((o) => <option key={o.id} value={o.id}>{o.label}</option>);
const UTILITY_NAMES = Object.fromEntries(Object.entries(UTILITY).map(([k, u]) => [k, u.name])) as Record<Utility, string>;

/** The same start in every complex that has none yet. */
export const SetUpAllButton = ({ projectIds }: { projectIds: string[] }) => (
  <ActButton
    label={projectIds.length === 1 ? "Set it up" : `Set up all ${projectIds.length}`}
    busyLabel="Setting up…"
    className="btn btn-secondary"
    act={async () => {
      for (const id of projectIds) {
        const res = await setUpServiceChargeAction(id);
        if (!res.ok) return res;
      }
      return { ok: true };
    }}
  />
);
export const SetUpButton = ({ projectId }: { projectId: string }) => <ActButton label="Set up the service charge" busyLabel="Setting up…" className="btn btn-primary" act={() => setUpServiceChargeAction(projectId)} />;

export function IssueButton({ projectId, month, seenTotal, totalText, villas }: { projectId: string; month: string; seenTotal: string; totalText: string; villas: number }) {
  return (
    <ActButton
      label="Issue bills"
      busyLabel="Issuing…"
      className="btn btn-primary"
      sure={`Issue ${villas} bills for ${monthName(month)}, ${totalText} in total? Owners will see them in their cabinet.`}
      act={() => issueBillsAction({ projectId, month, seenTotal })}
    />
  );
}
export const CancelBillsButton = ({ projectId, month }: { projectId: string; month: string }) => (
  <ActButton label="Cancel bills" busyLabel="Cancelling…" className="btn btn-secondary" sure={`Cancel the bills for ${monthName(month)}? Owners will no longer see them. You can issue them again.`} act={() => cancelBillsAction({ projectId, month })} />
);

const KINDS = { damage: "Damage", repair: "Repair", linen_replacement: "Linen or towels", extra_service: "Service for the owner" } as const;
export function ChargeVillaButton({ projectId, villas, today }: { projectId: string; villas: Option[]; today: string }) {
  return (
    <FormButton
      label="Charge one villa"
      className="btn btn-secondary"
      title="Charge one villa"
      description="For something broken, a repair, or a service the owner used. It goes into the owner's statement as its own line."
      submit="Add"
      initial={{ villaId: "", kind: "damage" as keyof typeof KINDS, date: today, what: "", amount: "" }}
      save={(v) => chargeVillaAction({ projectId, ...v })}
    >
      {(v, set) => (
        <>
          <Choice label="What happened" name="kind" value={v.kind} options={KINDS} onChange={(kind) => set({ kind })} />
          <Row label="Villa">
            <select value={v.villaId} onChange={(e) => set({ villaId: e.target.value })} required>
              <option value="">Choose</option>
              <Options list={villas} />
            </select>
          </Row>
          <Row label="Date">
            <input type="date" value={v.date} max={today} onChange={(e) => set({ date: e.target.value })} required />
          </Row>
          <Row label="What for" wide hint="The owner reads this.">
            <input value={v.what} maxLength={300} placeholder={v.kind === "extra_service" ? "Private chef, dinner for six" : "Duvet cover torn by guests, replaced"} onChange={(e) => set({ what: e.target.value })} required />
          </Row>
          <Row label="Amount, IDR">
            <input inputMode="decimal" value={v.amount} onChange={(e) => set({ amount: e.target.value })} required />
          </Row>
        </>
      )}
    </FormButton>
  );
}

export function CorrectionButton({ projectId, month, villas }: { projectId: string; month: string; villas: Option[] }) {
  return (
    <FormButton
      label="Add a correction"
      className="btn btn-ghost"
      title={`Correction for ${monthName(month)}`}
      submit="Add correction"
      initial={{ villaId: "", sign: "less" as "less" | "more", name: "", amount: "" }}
      save={(v) => addCorrectionAction({ projectId, month, ...v })}
    >
      {(v, set) => (
        <>
          <Choice label="The owner pays" name="sign" value={v.sign} options={{ less: "Less", more: "More" }} onChange={(sign) => set({ sign })} />
          <Row label="Villa">
            <select value={v.villaId} onChange={(e) => set({ villaId: e.target.value })} required>
              <option value="">Choose</option>
              <Options list={villas} />
            </select>
          </Row>
          <Row label="Amount, IDR">
            <input inputMode="decimal" value={v.amount} onChange={(e) => set({ amount: e.target.value })} required />
          </Row>
          <Row label="Reason" wide hint="The owner reads this.">
            <input value={v.name} maxLength={160} onChange={(e) => set({ name: e.target.value })} required />
          </Row>
        </>
      )}
    </FormButton>
  );
}
export const RemoveCorrectionButton = ({ projectId, id }: { projectId: string; id: string }) => <ActButton label="Remove" busyLabel="Removing…" className="fin-link" act={() => removeCorrectionAction({ projectId, id })} />;

// Settings ---------------------------------------------------------------------

export function AddStaffButton({ projectId, people }: { projectId: string; people: { id: string; name: string; role: string; elsewhere: number }[] }) {
  return (
    <FormButton
      label="Add people"
      title="People paid from the service charge"
      description="Their cost is taken from the posted payroll each month, with the company's contributions."
      submit="Add"
      initial={{ staffIds: [] as string[], sharePercent: "100", split: "area" as Split }}
      save={(v) => addStaffItemsAction({ projectId, ...v })}
    >
      {(v, set) => (
        <>
          <fieldset className="fin-choice">
            <legend>Who</legend>
            {people.length === 0 && <p className="empty-note">Everyone in the payroll is already in the list. Add new staff under Payroll.</p>}
            <div>
              {people.map((p) => (
                <label key={p.id}>
                  <input type="checkbox" checked={v.staffIds.includes(p.id)} onChange={(e) => set({ staffIds: e.target.checked ? [...v.staffIds, p.id] : v.staffIds.filter((x) => x !== p.id) })} />
                  {p.name}, {p.role}
                  {p.elsewhere > 0 && ` (${p.elsewhere}% elsewhere)`}
                </label>
              ))}
            </div>
          </fieldset>
          <Row label="Part of the salary this complex pays, %" hint="Less than 100 when the person also works in another complex.">
            <input inputMode="decimal" value={v.sharePercent} onChange={(e) => set({ sharePercent: e.target.value })} required />
          </Row>
          <Choice label="Split between villas" name="split" value={v.split} options={SPLIT} onChange={(split) => set({ split })} />
        </>
      )}
    </FormButton>
  );
}

export interface ItemFormValue {
  id: string;
  name: string;
  source: ItemSource;
  charge: ItemCharge;
  split: Split;
  sharePercent: string;
  amount: string;
  everyMonths: number;
  firstMonth: string;
  expenseTypes: string[];
  extraVillaIds: string[];
}

export function ItemButton({ projectId, item, villas, month, label, className }: { projectId: string; item?: ItemFormValue; villas: Option[]; month: string; label: string; className?: string }) {
  const initial = { ...(item ?? { id: "", name: "", source: "fixed", charge: "included", split: "area", sharePercent: "100", amount: "", everyMonths: 1, firstMonth: "", expenseTypes: [], extraVillaIds: [] }), utility: "electricity", serves: "common" } as ItemFormValue & { utility: Utility; serves: Serves };
  const SOURCES = { ...PRICED, costs: "Recorded expenses", meter: "A meter" };
  return (
    <FormButton label={label} className={className} size="lg" title={item?.name ?? "New item"} submit="Save" initial={initial} save={(v) => saveItemAction({ projectId, ...v } satisfies ItemInput)}>
      {(v, set) => {
        const priced = v.source in PRICED;
        const canBeExtra = v.source === "per_villa" || v.source === "per_ac";
        const charge = canBeExtra ? CHARGE : { included: CHARGE.included, off: CHARGE.off };
        return (
          <>
            <Row label="Name" wide hint="Owners see it in their bill.">
              <input value={v.name} maxLength={120} onChange={(e) => set({ name: e.target.value })} required />
            </Row>
            {!item && <Choice label="Where the amount comes from" name="source" value={v.source as keyof typeof SOURCES} options={SOURCES} onChange={(source) => set({ source, charge: v.charge === "extra" ? "included" : v.charge })} />}
            <Choice label="How it is paid" name="charge" value={v.charge} options={charge as Record<ItemCharge, string>} onChange={(c) => set({ charge: c })} />
            {!item && v.source === "meter" && (
              <>
                <Choice label="Meter" name="utility" value={v.utility} options={UTILITY_NAMES} onChange={(utility) => set({ utility })} />
                <Choice label="It serves" name="serves" value={v.serves} options={SERVES} onChange={(serves) => set({ serves })} />
              </>
            )}
            {priced && (
              <>
                <Row label={`${PRICED[v.source as PricedSource]}, IDR`} hint="Each time the work is done.">
                  <input inputMode="decimal" value={v.amount} onChange={(e) => set({ amount: e.target.value })} required={v.charge !== "off"} />
                </Row>
                <Row label="How often">
                  <select value={v.everyMonths} onChange={(e) => set({ everyMonths: Number(e.target.value), firstMonth: Number(e.target.value) > 1 ? v.firstMonth || month : "" })}>
                    {[1, 2, 3, 4, 6, 12].map((n) => (
                      <option key={n} value={n}>
                        {n === 1 ? "Every month" : n === 12 ? "Once a year" : `Every ${n} months`}
                      </option>
                    ))}
                  </select>
                </Row>
                {v.everyMonths > 1 && (
                  <Row label="First month">
                    <input type="month" value={v.firstMonth} onChange={(e) => set({ firstMonth: e.target.value })} required />
                  </Row>
                )}
              </>
            )}
            {v.source === "costs" && (
              <fieldset className="fin-choice">
                <legend>Kinds of expense. With none chosen it takes every shared expense no other item takes.</legend>
                <div>
                  {Object.entries(EXPENSE_TYPES).map(([k, name]) => (
                    <label key={k}>
                      <input type="checkbox" checked={v.expenseTypes.includes(k)} onChange={(e) => set({ expenseTypes: e.target.checked ? [...v.expenseTypes, k] : v.expenseTypes.filter((x) => x !== k) })} />
                      {name}
                    </label>
                  ))}
                </div>
              </fieldset>
            )}
            {v.charge === "extra" && (
              <fieldset className="fin-choice">
                <legend>Villas that ordered it</legend>
                <div>
                  {villas.map((o) => (
                    <label key={o.id}>
                      <input type="checkbox" checked={v.extraVillaIds.includes(o.id)} onChange={(e) => set({ extraVillaIds: e.target.checked ? [...v.extraVillaIds, o.id] : v.extraVillaIds.filter((x) => x !== o.id) })} />
                      {o.label}
                    </label>
                  ))}
                </div>
              </fieldset>
            )}
            {!canBeExtra && (
              <>
                <Choice label="Split between villas" name="split" value={v.split} options={SPLIT} onChange={(split) => set({ split })} />
                <Row label="Part this complex pays, %" hint="Less than 100 when another complex pays the rest.">
                  <input inputMode="decimal" value={v.sharePercent} onChange={(e) => set({ sharePercent: e.target.value })} required />
                </Row>
              </>
            )}
          </>
        );
      }}
    </FormButton>
  );
}
export const RemoveItemButton = ({ projectId, id, name }: { projectId: string; id: string; name: string }) => (
  <ActButton label="Remove" busyLabel="Removing…" className="fin-link" sure={`Remove "${name}" from the service charge? Issued bills do not change.`} act={() => removeItemAction({ projectId, id })} />
);

export function RulesButton({ projectId, rules }: { projectId: string; rules: { cleaningsPerWeek: string; extraCleaning: string; laundryBy: "own" | "supplier"; laundryName: string; laundryKg: string } }) {
  return (
    <FormButton label="Change" className="btn btn-secondary" title="Cleaning and laundry" submit="Save" initial={rules} save={(v) => saveRulesAction({ projectId, ...v })}>
      {(v, set) => (
        <>
          <Row label="Cleanings a week in the charge" hint="Full cleanings with fresh linen, for each villa.">
            <input inputMode="decimal" value={v.cleaningsPerWeek} onChange={(e) => set({ cleaningsPerWeek: e.target.value })} required />
          </Row>
          <Row label="One more cleaning, IDR" hint="Empty: extra cleanings are counted but not charged.">
            <input inputMode="decimal" value={v.extraCleaning} onChange={(e) => set({ extraCleaning: e.target.value })} />
          </Row>
          <Choice label="Who washes" name="by" value={v.laundryBy} options={{ own: "Our own laundry", supplier: "A laundry supplier" }} onChange={(laundryBy) => set({ laundryBy })} />
          <Row label="Name of the laundry">
            <input value={v.laundryName} maxLength={80} onChange={(e) => set({ laundryName: e.target.value })} />
          </Row>
          <Row label="Washing and ironing, IDR per kg" hint={v.laundryBy === "own" ? "Your own cost: water, electricity, detergent, wages and wear, divided by the kilograms washed." : "The price on the supplier's receipt."}>
            <input inputMode="decimal" value={v.laundryKg} onChange={(e) => set({ laundryKg: e.target.value })} />
          </Row>
        </>
      )}
    </FormButton>
  );
}

export function PriceButton({ projectId, utility, price, month }: { projectId: string; utility: Utility; price: string; month: string }) {
  const u = UTILITY[utility];
  return (
    <FormButton label={price ? "Change" : "Set price"} className="fin-link" size="sm" title={`Price of ${u.name.toLowerCase()}`} submit="Save price" initial={{ price, fromMonth: month }} save={(v) => savePriceAction({ projectId, utility, ...v })}>
      {(v, set) => (
        <>
          <Row label={`IDR for one ${u.unit}`} wide>
            <input inputMode="decimal" value={v.price} onChange={(e) => set({ price: e.target.value })} required />
          </Row>
          <Row label="From the month" wide hint="Earlier months keep the price they had.">
            <input type="month" value={v.fromMonth} onChange={(e) => set({ fromMonth: e.target.value })} required />
          </Row>
        </>
      )}
    </FormButton>
  );
}

export function VillaDatesButton({ projectId, villa }: { projectId: string; villa: { id: string; code: string; from: string; to: string } }) {
  return (
    <FormButton label="Dates" className="fin-link" size="sm" title={`When ${villa.code} pays`} description="Leave both empty if the villa always pays." submit="Save" initial={{ from: villa.from, to: villa.to }} save={(v) => saveVillaDatesAction({ projectId, villaId: villa.id, ...v })}>
      {(v, set) => (
        <>
          <Row label="First day" wide hint="For example, the day the villa was handed over.">
            <input type="date" value={v.from} onChange={(e) => set({ from: e.target.value })} />
          </Row>
          <Row label="Last day" wide>
            <input type="date" value={v.to} onChange={(e) => set({ to: e.target.value })} />
          </Row>
        </>
      )}
    </FormButton>
  );
}

// Meters and laundry -------------------------------------------------------------

export function AddMeterButton({ projectId, villas }: { projectId: string; villas: Option[] }) {
  return (
    <FormButton label="Add a meter" className="btn btn-secondary" title="Add a meter" submit="Add meter" initial={{ place: "common", utility: "electricity" as Utility, number: "" }} save={(v) => addMeterAction({ projectId, ...v })}>
      {(v, set) => (
        <>
          <Choice label="What it measures" name="utility" value={v.utility} options={UTILITY_NAMES} onChange={(utility) => set({ utility })} />
          <Row label="Where">
            <select value={v.place} onChange={(e) => set({ place: e.target.value })}>
              <option value="common">Common areas</option>
              <option value="office">Office</option>
              <Options list={villas} />
            </select>
          </Row>
          <Row label="Number on the meter" hint="Needed when a place has two meters.">
            <input value={v.number} maxLength={60} onChange={(e) => set({ number: e.target.value })} />
          </Row>
        </>
      )}
    </FormButton>
  );
}

export interface MeterFormRow {
  id: string;
  label: string;
  place: string;
  unit: string;
  start: string;
  end: string;
}
/** All meters on one page: walk around the complex and type. */
export function ReadingsForm({ projectId, month, rows, locked }: { projectId: string; month: string; rows: MeterFormRow[]; locked: boolean }) {
  const [v, setV] = React.useState(() => Object.fromEntries(rows.map((r) => [r.id, { start: r.start, end: r.end }])));
  const [saved, setSaved] = React.useState(false);
  const { busy, error, run } = useSave(() => setSaved(true));
  const set = (id: string, part: Partial<{ start: string; end: string }>) => {
    setSaved(false);
    setV((old) => ({ ...old, [id]: { ...old[id]!, ...part } }));
  };
  const read = (s: string) => (/^\d+([.,]\d+)?$/.test(s.trim()) ? Number(s.trim().replace(",", ".")) : null);
  return (
    <form
      className="sc-meters"
      onSubmit={(e) => {
        e.preventDefault();
        run(() => saveReadingsAction({ projectId, month, rows: rows.map((r) => ({ id: r.id, ...v[r.id]! })) }));
      }}
    >
      <ul>
        {rows.map((r) => {
          const [start, end] = [read(v[r.id]!.start), read(v[r.id]!.end)];
          const used = start !== null && end !== null ? end - start : null;
          return (
            <li key={r.id}>
              <span className="who">
                <b>{r.place}</b>
                <small>{r.label}</small>
              </span>
              <label>
                <span>Before</span>
                <input inputMode="decimal" value={v[r.id]!.start} disabled={locked} onChange={(e) => set(r.id, { start: e.target.value })} />
              </label>
              <label>
                <span>Now</span>
                <input inputMode="decimal" value={v[r.id]!.end} disabled={locked} onChange={(e) => set(r.id, { end: e.target.value })} />
              </label>
              <output data-tone={used !== null && used < 0 ? "danger" : undefined}>
                {used === null ? "Not read" : used < 0 ? "Lower than before" : `${used.toLocaleString("en-US", { maximumFractionDigits: 3 })} ${r.unit}`}
              </output>
            </li>
          );
        })}
      </ul>
      <Problem>{error}</Problem>
      {!locked && (
        <p className="acts">
          <span role="status">{saved && !busy ? "Saved" : ""}</span>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? "Saving…" : "Save readings"}
          </button>
        </p>
      )}
    </form>
  );
}

export function AddLaundryButton({ projectId, villas, date, today, kgPrice, supplier }: { projectId: string; villas: Option[]; date: string; today: string; kgPrice: string | null; supplier: boolean }) {
  return (
    <FormButton
      label="Add laundry"
      title="Add laundry"
      description="Weigh the linen of each villa separately when it leaves."
      submit="Add"
      initial={{ villaId: "", date, kg: "", inBase: "yes" as "yes" | "no", amount: "", receipt: "" }}
      save={(v) => addLaundryAction({ projectId, ...v })}
    >
      {(v, set) => (
        <>
          <Row label="Villa">
            <select value={v.villaId} onChange={(e) => set({ villaId: e.target.value })} required>
              <option value="">Choose</option>
              <Options list={villas} />
            </select>
          </Row>
          <Row label="Date">
            <input type="date" value={v.date} max={today} onChange={(e) => set({ date: e.target.value })} required />
          </Row>
          <Row label="Weight, kg" hint={kgPrice ? `${kgPrice} per kg` : "No price per kg is set, so enter the amount of the receipt."}>
            <input inputMode="decimal" value={v.kg} onChange={(e) => set({ kg: e.target.value })} required />
          </Row>
          <Row label="Amount on the receipt, IDR" hint={kgPrice ? "Only if it differs from weight × price." : undefined}>
            <input inputMode="decimal" value={v.amount} onChange={(e) => set({ amount: e.target.value })} required={!kgPrice} />
          </Row>
          <Choice label="This linen is from" name="base" value={v.inBase} options={{ yes: "A cleaning in the service charge", no: "An extra cleaning" }} onChange={(inBase) => set({ inBase })} />
          {supplier && (
            <Row label="Receipt number" wide>
              <input value={v.receipt} maxLength={80} onChange={(e) => set({ receipt: e.target.value })} />
            </Row>
          )}
        </>
      )}
    </FormButton>
  );
}
export const RemoveLaundryButton = ({ projectId, id }: { projectId: string; id: string }) => <ActButton label="Remove" busyLabel="Removing…" className="fin-link" sure="Remove this laundry entry?" act={() => removeLaundryAction({ projectId, id })} />;
