"use client";

import { ActButton, Choice, FormButton, Row } from "@/components/finance/finance-form";
import {
  createStatementCustomDeductionAction,
  deleteStatementCustomDeductionAction,
  deleteStatementSettingsOverrideAction,
  updateStatementCustomDeductionAction,
  updateStatementSettingsAction,
} from "@/features/finance/statement-settings-actions";
import { FEE_BASES, SOURCES, WAYS, rulesToFields, type StatementRules, type Way } from "@/features/finance/statement-rules";
import { parseMoneyToMinor } from "@/lib/money";

export interface Scopes {
  projects: { id: string; name: string }[];
  owners: { id: string; name: string }[];
}

const toForm = (fields: Record<string, string>) => {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) form.set(k, v);
  return form;
};
type Answer = { ok: boolean; error?: string; fieldErrors?: Record<string, string[]> };
const answer = (res: Answer) => (res.ok ? { ok: true as const } : { ok: false as const, error: Object.values(res.fieldErrors ?? {})[0]?.[0] ?? res.error ?? "That did not work. Try again." });

/** "project:id", "owner:id" or "" for everyone, as the two fields the server reads. */
const scopeFields = (scope: string) => {
  const [kind, id = ""] = scope.split(":");
  return { projectId: kind === "project" ? id : "", ownerId: kind === "owner" ? id : "" };
};

function ScopeOptions({ projects, owners }: Scopes) {
  return (
    <>
      {projects.length > 0 && (
        <optgroup label="One complex">
          {projects.map((p) => (
            <option key={p.id} value={`project:${p.id}`}>
              {p.name}
            </option>
          ))}
        </optgroup>
      )}
      {owners.length > 0 && (
        <optgroup label="One owner">
          {owners.map((o) => (
            <option key={o.id} value={`owner:${o.id}`}>
              {o.name}
            </option>
          ))}
        </optgroup>
      )}
    </>
  );
}

const percent = { type: "number", inputMode: "decimal", min: 0, max: 100, step: "0.001", required: true } as const;

/** The rules a statement is worked out by. `scope` is fixed when they already exist; `free` lets the person choose whose they are. */
export function RulesButton({ label, className, title, rules, scope = "", free }: { label: string; className: string; title: string; rules: StatementRules; scope?: string; free?: Scopes }) {
  return (
    <FormButton
      label={label}
      className={className}
      title={title}
      description="Statements that are already made stay as they are. The next ones follow the new rules."
      submit="Save"
      size="lg"
      initial={{ ...rules, scope }}
      save={async ({ scope: whose, ...v }) => answer(await updateStatementSettingsAction(null, toForm({ ...rulesToFields(v), ...scopeFields(whose) })))}
    >
      {(v, set) => {
        const taken = (name: string, key: "fee" | "tax" | "reserve") => (
          <>
            <Choice label={name} name={key} value={v[`${key}Way`]} options={WAYS} onChange={(w: Way) => set({ [`${key}Way`]: w })} />
            {v[`${key}Way`] === "formula" && (
              <Row label="Percent" hint={key === "fee" ? "An owner with terms of their own pays by those terms" : "Of all income of the month"}>
                <input {...percent} value={v[`${key}Pct`]} onChange={(e) => set({ [`${key}Pct`]: e.target.value })} />
              </Row>
            )}
            {v[`${key}Way`] !== "off" && (
              <Row label="Name the owner sees">
                <input required maxLength={60} value={v[`${key}Name`]} onChange={(e) => set({ [`${key}Name`]: e.target.value })} />
              </Row>
            )}
          </>
        );
        return (
          <>
            {free && (
              <Row label="For whom" wide hint="Rules of an owner go before the rules of a complex">
                <select required value={v.scope} onChange={(e) => set({ scope: e.target.value })}>
                  <option value="">Choose</option>
                  <ScopeOptions {...free} />
                </select>
              </Row>
            )}
            <Choice label="Income comes from" name="source" value={v.source} options={SOURCES} onChange={(source) => set({ source })} />
            {v.source === "ledger" && (
              <Row label="Currency of the statement" wide hint="Only records in this currency are counted. Statements made from bookings are always in rupiah.">
                <select value={v.currency} onChange={(e) => set({ currency: e.target.value })}>
                  {[...new Set([v.currency, "IDR", "USD", "EUR", "GBP", "AUD", "SGD"])].map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </select>
              </Row>
            )}
            {taken("Our management fee", "fee")}
            {v.feeWay === "formula" && (
              <>
                <Choice label="The fee is a percent of" name="base" value={v.feeBase} options={FEE_BASES} onChange={(feeBase) => set({ feeBase })} />
                {v.feeBase === "net" && <p className="fin-hint wide">Net income is what is left after platform fees, tax, costs of a rental pool, and cleaning, laundry and supplies for guests. Repairs, big purchases and utilities do not lower it.</p>}
              </>
            )}
            {taken("Tax", "tax")}
            {taken("Put aside for repairs", "reserve")}
            <div className="wide">
              <label className="fin-tick">
                <input type="checkbox" checked={v.costs} onChange={(e) => set({ costs: e.target.checked })} />
                Take off the costs of the villa and the owner&apos;s part of shared costs
              </label>
              <label className="fin-tick">
                <input type="checkbox" checked={v.platformFees} onChange={(e) => set({ platformFees: e.target.checked })} />
                Take off platform commission, bank and card fees
              </label>
            </div>
          </>
        );
      }}
    </FormButton>
  );
}

export function RemoveRules({ id, name }: { id: string; name: string }) {
  return (
    <ActButton
      label="Remove"
      sure={`Remove the separate rules of ${name}? New statements will follow the rules for everyone.`}
      act={async () => answer(await deleteStatementSettingsOverrideAction(toForm({ id })))}
    />
  );
}

export interface DeductionValues {
  id?: string;
  scope: string;
  label: string;
  mode: "formula" | "fixed";
  pct: string;
  amount: string;
  order: number;
  active: boolean;
}

export function DeductionButton({ label, className, currency, order, saved, ...scopes }: Scopes & { label: string; className: string; currency: string; /** Its place in the list when it is new. */ order: number; saved?: DeductionValues }) {
  return (
    <FormButton
      label={label}
      className={className}
      title={saved ? "Change what is taken off" : "Take off something else"}
      description="It appears as a line of its own in every new statement."
      submit="Save"
      initial={saved ?? { scope: "", label: "", mode: "fixed", pct: "", amount: "", order, active: true }}
      save={async (v: DeductionValues) => {
        let minor = "";
        if (v.mode === "fixed") {
          try {
            minor = parseMoneyToMinor(v.amount).toString();
          } catch {
            return { ok: false, error: "Enter an amount, for example 250000." };
          }
        }
        const form = toForm({
          ...(v.id ? { id: v.id } : {}),
          ...scopeFields(v.scope),
          label: v.label,
          mode: v.mode,
          pct: v.mode === "formula" ? v.pct : "",
          fixedAmountMinor: minor,
          sortOrder: String(v.order),
          active: v.active ? "on" : "",
        });
        return answer(await (v.id ? updateStatementCustomDeductionAction : createStatementCustomDeductionAction)(null, form));
      }}
    >
      {(v, set) => (
        <>
          <Row label="Name the owner sees" wide>
            <input required maxLength={80} placeholder="Garden care" value={v.label} onChange={(e) => set({ label: e.target.value })} />
          </Row>
          <Choice label="How much" name="mode" value={v.mode} options={{ fixed: "A sum every month", formula: "A percent of income" }} onChange={(mode) => set({ mode })} />
          {v.mode === "fixed" ? (
            <Row label={`Sum, ${currency}`} wide>
              <input required inputMode="decimal" value={v.amount} onChange={(e) => set({ amount: e.target.value })} />
            </Row>
          ) : (
            <Row label="Percent of all income" wide>
              <input {...percent} value={v.pct} onChange={(e) => set({ pct: e.target.value })} />
            </Row>
          )}
          <Row label="For whom" wide hint="An owner or a complex with lines of its own gets only those, not the ones for everyone">
            <select value={v.scope} onChange={(e) => set({ scope: e.target.value })}>
              <option value="">Everyone</option>
              <ScopeOptions {...scopes} />
            </select>
          </Row>
          <label className="fin-tick wide">
            <input type="checkbox" checked={v.active} onChange={(e) => set({ active: e.target.checked })} />
            Take it off in new statements
          </label>
        </>
      )}
    </FormButton>
  );
}

export function RemoveDeduction({ id, name }: { id: string; name: string }) {
  return <ActButton label="Remove" sure={`Remove "${name}"? New statements will not have it.`} act={async () => answer(await deleteStatementCustomDeductionAction(toForm({ id })))} />;
}
