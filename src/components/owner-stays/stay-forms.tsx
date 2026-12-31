"use client";

import * as React from "react";
import { inputCls, selectCls, textareaCls } from "@/components/admin/form-shell";
import { ActButton, Choice, FormButton, Row } from "@/components/finance/finance-form";
import {
  addEquivalenceMemberAction,
  archiveEquivalenceGroupAction,
  archiveOwnerStayPolicyAction,
  createEquivalenceGroupAction,
  createOwnerStayPolicyAction,
  removeEquivalenceMemberAction,
  updateEquivalenceGroupAction,
  updateOwnerStayPolicyAction,
} from "@/features/owner-stays/actions";
import { NO_LIMIT, isUnlimited } from "@/features/owner-stays/policy";
import type { OwnerStayPolicyRow } from "@/features/owner-stays/services";
import type { ActionResult } from "@/features/projects/actions";
import { parseMoneyToMinor } from "@/lib/money";

export interface Place {
  id: string;
  label: string;
}
type Act = (prev: ActionResult | null, fd: FormData) => Promise<ActionResult>;

async function send(act: Act, values: Record<string, string | number | boolean>) {
  const fd = new FormData();
  for (const [k, v] of Object.entries(values)) fd.set(k, String(v));
  const res = await act(null, fd);
  return res.ok ? ({ ok: true } as const) : { ok: false as const, error: res.error ?? "That did not work. Try again." };
}

const SMALL = "btn btn-ghost btn-sm";
const major = (minor: number | null) => (minor === null ? "" : String(minor / 100));
/** Percent of the usual price has two names in the records and one meaning. */
const NO_LIMIT_NAME = "No limit of nights";
const PERCENT = ["management_fee_on_expected_gross", "percent_of_expected_gross"];

export function RuleButton({ complexes, villas, rule }: { complexes: Place[]; villas: Place[]; rule?: OwnerStayPolicyRow }) {
  const percentName = rule && PERCENT.includes(rule.compensationModel) ? rule.compensationModel : PERCENT[0]!;
  return (
    <FormButton
      label={rule ? "Edit" : "Add a rule"}
      className={rule ? SMALL : undefined}
      title={rule ? rule.policyName : "Add a rule"}
      submit="Save"
      size="lg"
      initial={{
        at: rule?.villaId ? `v:${rule.villaId}` : rule?.projectId ? `p:${rule.projectId}` : "all",
        name: rule?.policyName ?? NO_LIMIT_NAME,
        nights: (!rule || isUnlimited(rule.freeNightsPerYear) ? "all" : "some") as "all" | "some",
        free: String(!rule || isUnlimited(rule.freeNightsPerYear) ? 14 : rule.freeNightsPerYear),
        high: rule?.freeNightsApplyToPeak ?? false,
        pay: (rule ? (PERCENT.includes(rule.compensationModel) ? "percent" : rule.compensationModel === "none" ? "none" : "sum") : "percent") as "percent" | "sum" | "none",
        percent: rule?.compensationPercent ?? "",
        sum: major(rule?.fixedCompensationMinor ?? null),
        costs: rule?.operationalCostModel ?? "none",
        costSum: major(rule?.fixedOperationalCostMinor ?? null),
        currency: rule?.currency ?? "IDR",
        move: Boolean(rule?.allowDisplacingGuestBookings && rule.relocationAllowed),
      }}
      save={async (v) => {
        const all = v.nights === "all";
        let sum = "";
        let costSum = "";
        try {
          if (!all && v.pay === "sum") sum = parseMoneyToMinor(v.sum).toString();
          if (!all && v.costs.startsWith("fixed")) costSum = parseMoneyToMinor(v.costSum).toString();
        } catch {
          return { ok: false, error: "Write the sum in numbers, for example 350000." };
        }
        return send(rule ? updateOwnerStayPolicyAction : createOwnerStayPolicyAction, {
          ...(rule ? { id: rule.id } : {}),
          policyName: v.name,
          projectId: v.at.startsWith("p:") ? v.at.slice(2) : "",
          villaId: v.at.startsWith("v:") ? v.at.slice(2) : "",
          freeNightsPerYear: all ? NO_LIMIT : v.free,
          freeNightsApplyToPeak: all || v.high,
          requiresApproval: rule?.requiresApproval ?? true,
          allowDisplacingGuestBookings: v.move,
          relocationAllowed: v.move || (rule?.relocationAllowed ?? true),
          operationalCostModel: all ? "none" : v.costs,
          fixedOperationalCostMinor: costSum,
          currency: v.currency,
          compensationModel: all ? "none" : v.pay === "percent" ? percentName : v.pay === "sum" ? "fixed_per_night" : "none",
          compensationPercent: !all && v.pay === "percent" ? v.percent : "",
          fixedCompensationMinor: sum,
        });
      }}
    >
      {(v, set) => (
        <>
          <Row label="Which villas" hint="A rule for one villa wins over the rule of its complex">
            <select className={selectCls} value={v.at} onChange={(e) => set({ at: e.target.value })}>
              <option value="all">All villas</option>
              <optgroup label="Every villa of a complex">
                {complexes.map((p) => (
                  <option key={p.id} value={`p:${p.id}`}>
                    {p.label}
                  </option>
                ))}
              </optgroup>
              <optgroup label="One villa">
                {villas.map((x) => (
                  <option key={x.id} value={`v:${x.id}`}>
                    {x.label}
                  </option>
                ))}
              </optgroup>
            </select>
          </Row>
          <Row label="Name" hint="Only your team sees it">
            <input required minLength={2} maxLength={160} className={inputCls} value={v.name} onChange={(e) => set({ name: e.target.value })} />
          </Row>
          <Choice
            label="How long the owner may live there"
            name="nights"
            value={v.nights}
            options={{ all: "No limit of nights", some: "Some free nights a year" }}
            onChange={(nights) => set({ nights, ...(nights === "some" && v.name === NO_LIMIT_NAME ? { name: "" } : nights === "all" && !v.name ? { name: NO_LIMIT_NAME } : {}) })}
          />
          {v.nights === "all" ? (
            <p className="stay-rule">
              <b>The Service Charge is always paid</b>
              Every month, also for the days when the owner lives in the villa. The nights themselves cost nothing. Cleanings, electricity and water come only in the bill of the Service Charge, so nothing is charged twice.
            </p>
          ) : (
            <>
              <Row label="Free nights in a year">
                <input required type="number" inputMode="numeric" min={0} max={365} className={inputCls} value={v.free} onChange={(e) => set({ free: e.target.value })} />
              </Row>
              <Row label="Currency">
                <select className={selectCls} value={v.currency} onChange={(e) => set({ currency: e.target.value })}>
                  {[...new Set([v.currency, "IDR", "USD", "EUR", "GBP", "AUD", "SGD"])].map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </select>
              </Row>
              <Choice label="Nights over the free ones" name="pay" value={v.pay} options={{ percent: "Part of the usual price", sum: "A fixed sum a night", none: "Free" }} onChange={(pay) => set({ pay })} />
              {v.pay === "percent" && (
                <Row label="Percent of the usual price">
                  <input required type="number" inputMode="decimal" min={0} max={100} step={0.5} className={inputCls} value={v.percent} onChange={(e) => set({ percent: e.target.value })} />
                </Row>
              )}
              {v.pay === "sum" && (
                <Row label={`For each night, ${v.currency}`}>
                  <input required inputMode="decimal" className={inputCls} value={v.sum} onChange={(e) => set({ sum: e.target.value })} />
                </Row>
              )}
              <Row label="Cleaning and utilities" wide={!v.costs.startsWith("fixed") && v.pay === "none"} hint={v.costs === "none" ? undefined : "The Service Charge already has them. Choose this only for a villa that does not pay it, or the owner pays twice."}>
                <select className={selectCls} value={v.costs} onChange={(e) => set({ costs: e.target.value })}>
                  <option value="none">In the Service Charge, nothing extra</option>
                  <option value="actual_costs">By the real cost, after the stay</option>
                  <option value="fixed_per_stay">A fixed sum for a stay</option>
                  <option value="fixed_per_night">A fixed sum for a night</option>
                </select>
              </Row>
              {v.costs.startsWith("fixed") && (
                <Row label={`For each ${v.costs === "fixed_per_stay" ? "stay" : "night"}, ${v.currency}`} wide={v.pay !== "none"}>
                  <input required inputMode="decimal" className={inputCls} value={v.costSum} onChange={(e) => set({ costSum: e.target.value })} />
                </Row>
              )}
              <label className="fin-tick">
                <input type="checkbox" checked={v.high} onChange={(e) => set({ high: e.target.checked })} />
                Free nights also count in high season
              </label>
            </>
          )}
          <label className="fin-tick">
            <input type="checkbox" checked={v.move} onChange={(e) => set({ move: e.target.checked })} />
            The owner can ask for nights when a guest is booked, and we move the guest
          </label>
        </>
      )}
    </FormButton>
  );
}

export function RemoveRuleButton({ id, name }: { id: string; name: string }) {
  return <ActButton label="Remove" busyLabel="Removing…" sure={`Remove the rule “${name}”? Stays that are already agreed keep their price.`} act={() => send(archiveOwnerStayPolicyAction, { id })} />;
}

export function GroupButton({ complexes, group }: { complexes: Place[]; group?: { id: string; name: string; projectId: string | null; description: string | null } }) {
  return (
    <FormButton
      label={group ? "Edit" : "Add a group"}
      className={group ? SMALL : undefined}
      title={group ? group.name : "Add a group of similar villas"}
      submit="Save"
      initial={{ name: group?.name ?? "", projectId: group?.projectId ?? "", description: group?.description ?? "" }}
      save={(v) => send(group ? updateEquivalenceGroupAction : createEquivalenceGroupAction, { ...v, ...(group ? { id: group.id } : {}) })}
    >
      {(v, set) => (
        <>
          <Row label="Name">
            <input required minLength={2} maxLength={160} className={inputCls} placeholder="Two bedrooms with a pool" value={v.name} onChange={(e) => set({ name: e.target.value })} />
          </Row>
          <Row label="Complex">
            <select className={selectCls} value={v.projectId} onChange={(e) => set({ projectId: e.target.value })}>
              <option value="">Any</option>
              {complexes.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </select>
          </Row>
          <Row label="Note for the team" wide>
            <textarea rows={2} maxLength={500} className={textareaCls} value={v.description} onChange={(e) => set({ description: e.target.value })} />
          </Row>
        </>
      )}
    </FormButton>
  );
}

export function RemoveGroupButton({ id, name }: { id: string; name: string }) {
  return <ActButton label="Remove" busyLabel="Removing…" sure={`Remove the group “${name}”? Guests can no longer be moved between its villas.`} act={() => send(archiveEquivalenceGroupAction, { id })} />;
}

export interface Level {
  rank: number;
  names: string[];
}

/** Puts a villa into a group, or changes its level. A smaller rank is a better villa. */
export function MemberButton({ groupId, villas, levels, member }: { groupId: string; villas: Place[]; levels: Level[]; member?: { villaId: string; name: string; rank: number; notes: string | null } }) {
  const ranks = levels.map((l) => l.rank);
  const best = Math.min(...ranks);
  const last = Math.max(...ranks);
  const choices: { rank: number; label: string }[] =
    levels.length === 0
      ? [{ rank: 100, label: "The first villa of the group" }]
      : [
          ...(best > 0 ? [{ rank: Math.max(0, best - 10), label: "Better than the others" }] : []),
          ...levels.map((l) => ({ rank: l.rank, label: `As good as ${l.names.filter((n) => n !== member?.name).join(", ") || "now"}` })),
          { rank: Math.min(1000, last + 10), label: "Simpler than the others" },
        ];
  return (
    <FormButton
      label={member ? "Change level" : "Add a villa"}
      className={member ? SMALL : "btn btn-sm"}
      title={member ? member.name : "Add a villa to the group"}
      description="A guest can be moved to a villa of the same level or a better one."
      submit="Save"
      initial={{ villaId: member?.villaId ?? "", rank: String(member?.rank ?? choices.find((c) => ranks.includes(c.rank))?.rank ?? 100), notes: member?.notes ?? "" }}
      save={(v) => send(addEquivalenceMemberAction, { groupId, villaId: v.villaId, qualityRank: v.rank, notes: v.notes })}
    >
      {(v, set) => (
        <>
          {!member && (
            <Row label="Villa">
              <select required className={selectCls} value={v.villaId} onChange={(e) => set({ villaId: e.target.value })}>
                <option value="" disabled>
                  Choose
                </option>
                {villas.map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.label}
                  </option>
                ))}
              </select>
            </Row>
          )}
          <Row label="How good it is" wide={Boolean(member)}>
            <select className={selectCls} value={v.rank} onChange={(e) => set({ rank: e.target.value })}>
              {choices.map((c) => (
                <option key={c.rank} value={c.rank}>
                  {c.label}
                </option>
              ))}
            </select>
          </Row>
          <Row label="Note for the team" wide>
            <input maxLength={500} className={inputCls} placeholder="The pool is smaller" value={v.notes} onChange={(e) => set({ notes: e.target.value })} />
          </Row>
        </>
      )}
    </FormButton>
  );
}

export function RemoveMemberButton({ id, name }: { id: string; name: string }) {
  return (
    <ActButton
      label="Remove"
      busyLabel="Removing…"
      sure={`Take ${name} out of the group? Guests are no longer moved to it.`}
      act={() => send((_p, fd) => removeEquivalenceMemberAction(fd), { id })}
    />
  );
}
