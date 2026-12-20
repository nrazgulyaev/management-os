"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { HandoffBadge } from "@/components/dashboard/primitives";
import { Field, inputCls, selectCls, textareaCls } from "@/components/admin/form-shell";
import {
  DEFAULT_PROBABILITY,
  fmtUsdMinor,
  STAGE_LABEL,
  STAGES,
  weightedMinor,
  type Stage,
} from "@/lib/development/capital-raise/capital-raise-pure";
import {
  addProspectNoteAction,
  convertProspectAction,
  createProspectAction,
  moveProspectStageAction,
  saveRaiseTargetAction,
  updateProspectAction,
} from "@/lib/development/server/capital-raise/capital-raise-actions";
import { formatDate } from "@/lib/utils";

// Money crosses the server/client boundary as decimal strings of USD minor units.
export interface RaiseData {
  project: { id: string; name: string };
  target: { targetMinor: string; targetCloseDate: string | null; notes: string | null } | null;
  prospects: {
    id: string; investorId: string | null; investorCode: string | null; name: string;
    contactEmail: string | null; contactPhone: string | null; amountMinor: string; probabilityPct: number;
    stage: Stage; expectedCloseDate: string | null; ownerUserId: string | null; ownerName: string | null;
    notes: string | null; commitmentId: string | null; commitmentCode: string | null;
    convertedAt: string | null; updatedAt: string;
  }[];
  activity: { id: string; prospectId: string; kind: string; body: string | null; actorName: string | null; createdAt: string }[];
  users: { id: string; name: string }[];
  investors: { id: string; code: string; name: string }[];
  committedMinor: string;
  receivedDrawdownsMinor: string;
  receivedCallsMinor: string;
  pipeline: { unweightedMinor: string; weightedMinor: string; count: number };
  capacity: { uncommittedMinor: string | null; uncoveredWeightedMinor: string | null; uncoveredUnweightedMinor: string | null };
  need: { source: "feasibility_baseline" | "project_budget" | "none"; minor: string | null; label: string };
  gap: {
    needMinor: string | null; receivedMinor: string; committedUncalledMinor: string; expectedMinor: string;
    gapMinor: string | null; surplusMinor: string | null; coveragePct: number | null;
  };
}

type R = { ok: boolean; error?: string };
const big = (v: string | null) => (v === null ? null : BigInt(v));
const usd = (v: string | null) => fmtUsdMinor(big(v));
/** Cents -> plain major-units string for form inputs. */
const toMajor = (m: string) => {
  const b = BigInt(m);
  const frac = (b % 100n).toString().padStart(2, "0");
  return `${b / 100n}${frac === "00" ? "" : "." + frac}`;
};

function useRun() {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const run = <T extends R>(fn: () => Promise<T>, onOk?: (r: T) => void) => {
    setError(null);
    start(async () => {
      const r = await fn();
      if (!r.ok) setError(r.error ?? "Something went wrong.");
      else onOk?.(r);
      router.refresh();
    });
  };
  return { pending, error, run };
}

const STAGE_TONE: Record<Stage, "soft" | "info" | "gold" | "ok" | "danger"> = {
  contacted: "soft", interested: "info", soft_circled: "gold", committed: "ok", declined: "danger",
};

export function RaiseClient({
  projects, selectedId, data,
}: { projects: { id: string; name: string }[]; selectedId: string; data: RaiseData | null }) {
  const router = useRouter();
  return (
    <div className="flex flex-col gap-6">
      <div className="flex items-center gap-3">
        <span className="label">Project</span>
        <select
          className={selectCls + " max-w-[320px]"}
          value={selectedId}
          onChange={(e) => router.push(`/development-os/investors/raise?project=${e.target.value}`)}
        >
          {projects.map((p) => (
            <option key={p.id} value={p.id}>{p.name}</option>
          ))}
        </select>
      </div>
      {!data ? (
        <div className="card p-6 text-[13px] text-ink-3">Could not load this project&apos;s raise data. Try again.</div>
      ) : (
        <>
          <FundingGap data={data} />
          <Capacity data={data} />
          <TargetForm key={`t-${data.project.id}-${data.target?.targetMinor ?? "x"}`} data={data} />
          <Pipeline key={`p-${data.project.id}`} data={data} />
        </>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
function FundingGap({ data }: { data: RaiseData }) {
  const g = data.gap;
  const need = big(g.needMinor);
  const segs = [
    { key: "received", label: "Received", v: BigInt(g.receivedMinor), cls: "bg-ok" },
    { key: "committed", label: "Committed, not yet received", v: BigInt(g.committedUncalledMinor), cls: "bg-ink-2" },
    { key: "expected", label: "Expected (probability-weighted soft-circles)", v: BigInt(g.expectedMinor), cls: "bg-ink-3" },
  ];
  const covered = segs.reduce((a, s) => a + s.v, 0n);
  const denom = need && need > covered ? need : covered > 0n ? covered : 1n;
  const pct = (v: bigint) => Number((v * 10000n) / denom) / 100;
  return (
    <section className="card p-4 flex flex-col gap-3">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <span className="label">Funding gap</span>
        {g.coveragePct !== null && (
          <HandoffBadge tone={g.gapMinor === 0n.toString() || g.gapMinor === "0" ? "ok" : "warn"}>
            {g.coveragePct.toFixed(1)}% covered
          </HandoffBadge>
        )}
      </div>
      {need === null ? (
        <p className="text-[13px] text-ink-3">
          {data.need.label}. Add a baseline model in Feasibility or budget lines under Finance to see the funding need and the gap.
        </p>
      ) : (
        <>
          <p className="text-[12px] text-ink-3">
            Need <strong className="text-ink">{usd(g.needMinor)}</strong> — {data.need.label}.
          </p>
          <div className="flex h-5 w-full overflow-hidden rounded bg-line-soft" role="img" aria-label="Funding stack">
            {segs.map((s) => (
              <div key={s.key} className={s.cls} style={{ width: `${pct(s.v)}%` }} title={`${s.label}: ${fmtUsdMinor(s.v)}`} />
            ))}
          </div>
        </>
      )}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-[13px]">
        {segs.map((s) => (
          <div key={s.key}>
            <div className="flex items-center gap-1.5 text-[11px] text-ink-3"><span className={`inline-block h-2 w-2 rounded-sm ${s.cls}`} />{s.label}</div>
            <div className="num text-[15px]">{fmtUsdMinor(s.v)}</div>
          </div>
        ))}
        <div>
          <div className="text-[11px] text-ink-3">{g.surplusMinor && g.surplusMinor !== "0" ? "Surplus over need" : "Gap (still to raise)"}</div>
          <div className={`num text-[15px] ${g.gapMinor && g.gapMinor !== "0" ? "text-danger" : ""}`}>
            {g.surplusMinor && g.surplusMinor !== "0" ? usd(g.surplusMinor) : usd(g.gapMinor)}
          </div>
        </div>
      </div>
      <p className="text-[11px] text-ink-3">
        Received = confirmed capital drawdowns ({usd(data.receivedDrawdownsMinor)}) + capital-call receipts ({usd(data.receivedCallsMinor)}).
        Committed counts all non-cancelled commitments on this project ({usd(data.committedMinor)}).
      </p>
    </section>
  );
}

function Capacity({ data }: { data: RaiseData }) {
  const c = data.capacity;
  const over = c.uncommittedMinor !== null && BigInt(c.uncommittedMinor) < 0n;
  const Stat = ({ label, value, hint }: { label: string; value: string; hint?: string }) => (
    <div className="card p-3">
      <div className="label">{label}</div>
      <div className="num text-[18px] mt-1">{value}</div>
      {hint && <div className="text-[11px] text-ink-3 mt-0.5">{hint}</div>}
    </div>
  );
  return (
    <section className="grid grid-cols-2 md:grid-cols-5 gap-3">
      <Stat label="Raise target" value={data.target ? usd(data.target.targetMinor) : "Not set"} hint={data.target?.targetCloseDate ? `Close by ${formatDate(data.target.targetCloseDate, "short")}` : undefined} />
      <Stat label="Committed" value={usd(data.committedMinor)} />
      <Stat label="Soft-circled (unweighted)" value={usd(data.pipeline.unweightedMinor)} hint={`${data.pipeline.count} open prospects`} />
      <Stat label="Soft-circled (weighted)" value={usd(data.pipeline.weightedMinor)} />
      <Stat
        label={over ? "Over-subscribed by" : "Uncommitted capacity"}
        value={c.uncommittedMinor === null ? "—" : fmtUsdMinor(over ? -BigInt(c.uncommittedMinor) : BigInt(c.uncommittedMinor))}
        hint={c.uncoveredWeightedMinor === null ? "Set a target to see capacity" : `After weighted pipeline: ${usd(c.uncoveredWeightedMinor)}`}
      />
    </section>
  );
}

function TargetForm({ data }: { data: RaiseData }) {
  const { pending, error, run } = useRun();
  const [amount, setAmount] = useState(data.target ? toMajor(data.target.targetMinor) : "");
  const [date, setDate] = useState(data.target?.targetCloseDate ?? "");
  const [notes, setNotes] = useState(data.target?.notes ?? "");
  return (
    <form
      className="card p-4 flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        run(() => saveRaiseTargetAction({ projectId: data.project.id, targetUsd: amount, targetCloseDate: date || null, notes: notes || null }));
      }}
    >
      <span className="label">Raise target for {data.project.name}</span>
      <div className="grid grid-cols-1 md:grid-cols-[1fr_1fr_2fr_auto] gap-3 items-end">
        <Field label="Target (USD)"><input className={inputCls} value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="2,500,000" required /></Field>
        <Field label="Target close date"><input type="date" className={inputCls} value={date} onChange={(e) => setDate(e.target.value)} /></Field>
        <Field label="Notes"><input className={inputCls} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={4000} /></Field>
        <Button type="submit" disabled={pending || !amount.trim()}>{pending ? "Saving…" : "Save target"}</Button>
      </div>
      {error && <p className="text-[12px] text-danger">{error}</p>}
    </form>
  );
}

// ---------------------------------------------------------------------------
type P = RaiseData["prospects"][number];

function Pipeline({ data }: { data: RaiseData }) {
  const [adding, setAdding] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  return (
    <section className="flex flex-col gap-3">
      <div className="flex items-center justify-between">
        <span className="label">Pipeline</span>
        <Button type="button" onClick={() => setAdding((v) => !v)}>{adding ? "Close" : "Add prospect"}</Button>
      </div>
      {adding && <ProspectForm data={data} onDone={() => setAdding(false)} />}
      {data.prospects.length === 0 && !adding && (
        <div className="card p-6 text-[13px] text-ink-3">No prospects for this project yet. Add the first one to start tracking the raise.</div>
      )}
      <div className="grid grid-cols-1 lg:grid-cols-5 gap-3 items-start">
        {STAGES.map((stage) => {
          const items = data.prospects.filter((p) => p.stage === stage);
          const total = items.reduce((a, p) => a + BigInt(p.amountMinor), 0n);
          return (
            <div key={stage} className="card p-3 flex flex-col gap-2 min-h-[80px]">
              <div className="flex items-center justify-between">
                <HandoffBadge tone={STAGE_TONE[stage]}>{STAGE_LABEL[stage]}</HandoffBadge>
                <span className="text-[11px] text-ink-3 num">{items.length} · {fmtUsdMinor(total)}</span>
              </div>
              {items.map((p) => (
                <ProspectCard key={p.id} p={p} data={data} open={openId === p.id} onToggle={() => setOpenId(openId === p.id ? null : p.id)} />
              ))}
            </div>
          );
        })}
      </div>
    </section>
  );
}

function ProspectCard({ p, data, open, onToggle }: { p: P; data: RaiseData; open: boolean; onToggle: () => void }) {
  const { pending, error, run } = useRun();
  const converted = p.convertedAt !== null;
  const acts = data.activity.filter((a) => a.prospectId === p.id);
  const [note, setNote] = useState("");
  const [editing, setEditing] = useState(false);
  const [converting, setConverting] = useState(false);
  return (
    <div className="rounded border border-line-soft p-2.5 text-[12.5px] flex flex-col gap-1.5">
      <button type="button" className="text-left" onClick={onToggle}>
        <div className="row-title">{p.name}</div>
        <div className="num">{fmtUsdMinor(BigInt(p.amountMinor))} · {p.probabilityPct}%</div>
        <div className="text-[11px] text-ink-3">
          Weighted {fmtUsdMinor(weightedMinor(BigInt(p.amountMinor), p.probabilityPct))}
          {p.expectedCloseDate ? ` · close ${formatDate(p.expectedCloseDate, "short")}` : ""}
          {p.ownerName ? ` · ${p.ownerName}` : ""}
        </div>
      </button>
      {converted ? (
        <HandoffBadge tone="ok">Converted{p.commitmentCode ? ` · ${p.commitmentCode}` : ""}</HandoffBadge>
      ) : (
        <select
          className={selectCls}
          value={p.stage}
          disabled={pending}
          onChange={(e) => run(() => moveProspectStageAction({ id: p.id, stage: e.target.value }))}
          aria-label="Move to stage"
        >
          {STAGES.map((s) => (
            <option key={s} value={s}>{STAGE_LABEL[s]}</option>
          ))}
        </select>
      )}
      {error && <p className="text-[11px] text-danger">{error}</p>}
      {open && (
        <div className="flex flex-col gap-2 border-t border-line-soft pt-2">
          {(p.contactEmail || p.contactPhone) && <div className="text-[11px] text-ink-3">{[p.contactEmail, p.contactPhone].filter(Boolean).join(" · ")}</div>}
          {p.investorCode && <div className="text-[11px] text-ink-3">Investor {p.investorCode}</div>}
          {p.notes && <div className="text-[12px]">{p.notes}</div>}
          {!converted && (
            <div className="flex gap-2 flex-wrap">
              <Button type="button" onClick={() => setEditing((v) => !v)}>{editing ? "Cancel edit" : "Edit"}</Button>
              {p.stage !== "declined" && <Button type="button" onClick={() => setConverting((v) => !v)}>Convert to commitment</Button>}
            </div>
          )}
          {editing && <ProspectForm data={data} existing={p} onDone={() => setEditing(false)} />}
          {converting && <ConvertForm p={p} onDone={() => setConverting(false)} />}
          <form
            className="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              run(() => addProspectNoteAction({ id: p.id, body: note }), () => setNote(""));
            }}
          >
            <input className={inputCls} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Log a call, meeting or note" maxLength={2000} />
            <Button type="submit" disabled={pending || !note.trim()}>Log</Button>
          </form>
          <ul className="flex flex-col gap-1">
            {acts.length === 0 && <li className="text-[11px] text-ink-3">No activity yet.</li>}
            {acts.map((a) => (
              <li key={a.id} className="text-[11px] text-ink-3">
                <span className="text-ink-2">{formatDate(a.createdAt, "short")}</span>
                {a.actorName ? ` · ${a.actorName}` : ""} · {a.kind.replace("_", " ")}{a.body ? ` — ${a.body}` : ""}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

function ConvertForm({ p, onDone }: { p: P; onDone: () => void }) {
  const { pending, error, run } = useRun();
  const [share, setShare] = useState("");
  const [priority, setPriority] = useState("1");
  const [type, setType] = useState("lp_private");
  return (
    <form
      className="flex flex-col gap-2 rounded border border-line-soft p-2"
      onSubmit={(e) => {
        e.preventDefault();
        run(
          () => convertProspectAction({ id: p.id, profitSharePercent: share, capitalReturnPriority: Number(priority) || 1, investorType: type }),
          onDone,
        );
      }}
    >
      <p className="text-[11px] text-ink-3">
        Creates an unsigned commitment of {fmtUsdMinor(BigInt(p.amountMinor))} (USD)
        {p.investorId ? " for the linked investor." : " and a new investor record from this prospect."} Signing is gated by KYC later.
      </p>
      <Field label="Profit share (%)"><input className={inputCls} value={share} onChange={(e) => setShare(e.target.value)} placeholder="e.g. 12.5" required /></Field>
      <Field label="Capital return priority"><input className={inputCls} type="number" min={1} max={20} value={priority} onChange={(e) => setPriority(e.target.value)} /></Field>
      {!p.investorId && (
        <Field label="Investor type">
          <select className={selectCls} value={type} onChange={(e) => setType(e.target.value)}>
            <option value="lp_private">Private LP</option>
            <option value="lp_institutional">Institutional LP</option>
            <option value="gp">General partner</option>
            <option value="landowner_jv">Landowner JV</option>
          </select>
        </Field>
      )}
      <Button type="submit" disabled={pending || !share.trim()}>{pending ? "Converting…" : "Create commitment"}</Button>
      {error && <p className="text-[11px] text-danger">{error}</p>}
    </form>
  );
}

function ProspectForm({ data, existing, onDone }: { data: RaiseData; existing?: P; onDone: () => void }) {
  const { pending, error, run } = useRun();
  const [investorId, setInvestorId] = useState(existing?.investorId ?? "");
  const [name, setName] = useState(existing?.name ?? "");
  const [email, setEmail] = useState(existing?.contactEmail ?? "");
  const [phone, setPhone] = useState(existing?.contactPhone ?? "");
  const [amount, setAmount] = useState(existing ? toMajor(existing.amountMinor) : "");
  const [stage, setStage] = useState<Stage>(existing?.stage ?? "contacted");
  const [prob, setProb] = useState(String(existing?.probabilityPct ?? DEFAULT_PROBABILITY.contacted));
  const [close, setClose] = useState(existing?.expectedCloseDate ?? "");
  const [owner, setOwner] = useState(existing?.ownerUserId ?? "");
  const [notes, setNotes] = useState(existing?.notes ?? "");
  const linked = investorId !== "";
  return (
    <form
      className="card p-4 flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        const body = {
          name: name || data.investors.find((i) => i.id === investorId)?.name || "",
          investorId: investorId || null,
          contactEmail: email || null,
          contactPhone: phone || null,
          amountUsd: amount,
          probabilityPct: Number(prob),
          stage,
          expectedCloseDate: close || null,
          ownerUserId: owner || null,
          notes: notes || null,
        };
        run(
          () => (existing ? updateProspectAction({ id: existing.id, ...body }) : createProspectAction({ projectId: data.project.id, ...body })),
          onDone,
        );
      }}
    >
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        <Field label="Existing investor" hint="Optional — otherwise enter a name below.">
          <select className={selectCls} value={investorId} onChange={(e) => setInvestorId(e.target.value)}>
            <option value="">New prospect (not yet an investor)</option>
            {data.investors.map((i) => (
              <option key={i.id} value={i.id}>{i.name} ({i.code})</option>
            ))}
          </select>
        </Field>
        <Field label="Name"><input className={inputCls} value={name} onChange={(e) => setName(e.target.value)} disabled={linked} required={!linked} maxLength={200} /></Field>
        <Field label="Amount (USD)"><input className={inputCls} value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="250,000" required /></Field>
        <Field label="Email"><input className={inputCls} type="email" value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
        <Field label="Phone"><input className={inputCls} value={phone} onChange={(e) => setPhone(e.target.value)} maxLength={64} /></Field>
        <Field label="Stage">
          <select
            className={selectCls}
            value={stage}
            onChange={(e) => {
              const s = e.target.value as Stage;
              setStage(s);
              if (!existing) setProb(String(DEFAULT_PROBABILITY[s]));
            }}
          >
            {STAGES.map((s) => (
              <option key={s} value={s}>{STAGE_LABEL[s]}</option>
            ))}
          </select>
        </Field>
        <Field label="Probability (%)"><input className={inputCls} type="number" min={0} max={100} value={prob} onChange={(e) => setProb(e.target.value)} /></Field>
        <Field label="Expected close"><input className={inputCls} type="date" value={close} onChange={(e) => setClose(e.target.value)} /></Field>
        <Field label="Owner">
          <select className={selectCls} value={owner} onChange={(e) => setOwner(e.target.value)}>
            <option value="">{existing ? "Unassigned" : "Me"}</option>
            {data.users.map((u) => (
              <option key={u.id} value={u.id}>{u.name}</option>
            ))}
          </select>
        </Field>
      </div>
      <Field label="Notes"><textarea className={textareaCls} rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={4000} /></Field>
      <div className="flex gap-2 items-center">
        <Button type="submit" disabled={pending}>{pending ? "Saving…" : existing ? "Save changes" : "Add prospect"}</Button>
        {error && <span className="text-[12px] text-danger">{error}</span>}
      </div>
    </form>
  );
}
