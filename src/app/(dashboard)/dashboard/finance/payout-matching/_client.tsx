"use client";

import { showDate } from "@/lib/display";
import * as React from "react";
import { useRouter } from "next/navigation";
import { Modal, ModalBody, ModalFooter, ModalHeader } from "@/components/ui/modal";
import {
  closePayoutAction,
  decidePayoutLineAction,
  importPayoutReportAction,
  linkPayoutLineAction,
  recheckPayoutAction,
  removePayoutReportAction,
  savePayoutSettingsAction,
  waiveExpectedPayoutAction,
} from "@/features/payout-matching/actions";
import {
  FIELDS,
  PLATFORMS,
  PLATFORM_KEYS,
  detectDateOrder,
  guessColumns,
  headerRow,
  money,
  readReport,
  type Mapping,
  type Platform,
} from "@/features/payout-matching/pure";
import { readTable } from "@/features/payout-matching/read-table";

type Result = { ok: boolean; error?: string };

/** One action at a time, its error beside it, the page reloaded after success. */
function useRun() {
  const router = useRouter();
  const [busy, start] = React.useTransition();
  const [error, setError] = React.useState<string | null>(null);
  const run = (work: () => Promise<Result>, done?: () => void) =>
    start(async () => {
      setError(null);
      const res = await work().catch((): Result => ({ ok: false, error: "That did not work. Try again." }));
      if (res.ok) {
        done?.();
        router.refresh();
      } else setError(res.error ?? "That did not work. Try again.");
    });
  return { busy, error, run, setError };
}

const Problem = ({ text }: { text: string | null }) =>
  text ? (
    <p role="alert" className="text-[13px] text-danger my-2 [overflow-wrap:anywhere]">
      {text}
    </p>
  ) : null;

export function RunButton({ kind, id, label, primary }: { kind: "close" | "recheck" | "remove" | "restore"; id: string; label: string; primary?: boolean }) {
  const { busy, error, run } = useRun();
  const work = {
    close: () => closePayoutAction({ payoutId: id }),
    recheck: () => recheckPayoutAction({ payoutId: id }),
    remove: () => removePayoutReportAction({ reportId: id }),
    restore: () => waiveExpectedPayoutAction({ bookingId: id, reason: "" }),
  }[kind];
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <button type="button" className={`btn btn-sm ${primary ? "btn-accent" : "btn-ghost"}`} disabled={busy} onClick={() => run(work)}>
        {label}
      </button>
      <Problem text={error} />
    </span>
  );
}

// ── upload ───────────────────────────────────────────────────────────────────

interface Chosen {
  name: string;
  table: string[][];
}
const EMPTY: Mapping = { columns: {}, currency: "IDR", dateOrder: null, skipTypes: [] };

export function UploadReportButton({ saved }: { saved: Partial<Record<Platform, Mapping>> }) {
  const router = useRouter();
  const { busy, error, run, setError } = useRun();
  const [open, setOpen] = React.useState(false);
  const [platform, setPlatform] = React.useState<Platform>("airbnb");
  const [chosen, setChosen] = React.useState<Chosen | null>(null);
  const [mapping, setMapping] = React.useState<Mapping>(EMPTY);
  const [done, setDone] = React.useState<{ reportId: string; text: string } | null>(null);

  const headers = chosen ? chosen.table[headerRow(chosen.table)].map((h) => h.trim()) : [];
  const names = [...new Set(headers.filter(Boolean))];

  function mappingFor(p: Platform, columns: string[]): Mapping {
    const before = saved[p];
    const fits = before && Object.values(before.columns).every((c) => !c || columns.includes(c));
    return fits ? before : { ...EMPTY, columns: guessColumns(columns) };
  }

  function reset() {
    setChosen(null);
    setDone(null);
    setError(null);
  }

  async function pick(file: File | undefined) {
    reset();
    if (!file) return;
    const read = await readTable(file.name, await file.arrayBuffer());
    if (!read.ok) return setError(read.error);
    setChosen({ name: file.name, table: read.table });
    setMapping(mappingFor(platform, read.table[headerRow(read.table)].map((h) => h.trim())));
  }

  const typeColumn = mapping.columns.type ? headers.indexOf(mapping.columns.type) : -1;
  const types =
    chosen && typeColumn >= 0
      ? [...new Set(chosen.table.slice(headerRow(chosen.table) + 1).map((r) => (r[typeColumn] ?? "").trim()).filter(Boolean))].slice(0, 30)
      : [];
  const dateCells = chosen
    ? (["paidOn", "checkIn", "checkOut"] as const).flatMap((f) => {
        const at = mapping.columns[f] ? headers.indexOf(mapping.columns[f]!) : -1;
        return at < 0 ? [] : chosen.table.slice(headerRow(chosen.table) + 1).map((r) => r[at] ?? "");
      })
    : [];
  const askDateOrder = detectDateOrder(dateCells) === "ambiguous";
  const preview = chosen ? readReport(chosen.table, mapping) : null;
  const sums = new Map<string, bigint>();
  if (preview?.ok) for (const l of preview.lines) sums.set(l.currency, (sums.get(l.currency) ?? 0n) + l.amountMinor);

  const submit = () =>
    run(async () => {
      const res = await importPayoutReportAction({ platform, fileName: chosen!.name, table: chosen!.table, mapping });
      if (!res.ok) return res;
      setDone({
        reportId: res.reportId,
        text: res.alreadyUploaded
          ? "This file was uploaded before. Nothing was added twice."
          : `${res.added} lines added.${res.repeated ? ` ${res.repeated} were already there and were not added again.` : ""}${
              res.skippedEmpty + res.skippedType ? ` ${res.skippedEmpty + res.skippedType} rows without a payment were left out.` : ""
            }`,
      });
      return res;
    });

  return (
    <>
      <button type="button" className="btn btn-accent btn-sm" data-testid="payout-upload-trigger" onClick={() => { reset(); setOpen(true); }}>
        Upload payout report
      </button>
      <Modal open={open} onOpenChange={setOpen} size="lg">
        <ModalHeader title="Upload payout report" description="CSV or XLSX, up to 4 MB and 5,000 rows. Nothing is posted into finance." onClose={() => setOpen(false)} />
        <ModalBody>
          {done ? (
            <p role="status" className="text-[14px]">{done.text}</p>
          ) : (
            <>
              <div className="field-row">
                <label className="field">
                  <span className="field-label">Platform</span>
                  <select
                    className="select"
                    value={platform}
                    onChange={(e) => {
                      const p = e.target.value as Platform;
                      setPlatform(p);
                      if (chosen) setMapping(mappingFor(p, names));
                    }}
                  >
                    {PLATFORM_KEYS.map((k) => (
                      <option key={k} value={k}>{PLATFORMS[k].name}</option>
                    ))}
                  </select>
                </label>
                <label className="field">
                  <span className="field-label">File</span>
                  <input className="input" type="file" accept=".csv,.tsv,.txt,.xlsx,.xls" onChange={(e) => void pick(e.target.files?.[0])} />
                </label>
              </div>
              {chosen && (
                <>
                  <p className="text-[13px] text-ink-3 mb-2">
                    Check which column is which. Your choice is remembered for {PLATFORMS[platform].name}. Use the amount the platform pays you for each
                    line, not a total of the whole payout.
                  </p>
                  <div className="grid gap-x-3 sm:grid-cols-2">
                    {FIELDS.map((f) => (
                      <label className="field" key={f.key}>
                        <span className="field-label">{f.label}{f.required ? " *" : ""}</span>
                        <select
                          className="select"
                          value={mapping.columns[f.key] ?? ""}
                          onChange={(e) => setMapping({ ...mapping, columns: { ...mapping.columns, [f.key]: e.target.value || undefined }, ...(f.key === "type" ? { skipTypes: [] } : {}) })}
                        >
                          <option value="">Not in this file</option>
                          {names.map((h) => (
                            <option key={h} value={h}>{h}</option>
                          ))}
                        </select>
                      </label>
                    ))}
                    {!mapping.columns.currency && (
                      <label className="field">
                        <span className="field-label">Currency of the whole file</span>
                        <select className="select" value={mapping.currency} onChange={(e) => setMapping({ ...mapping, currency: e.target.value })}>
                          {["IDR", "USD", "EUR", "AUD", "SGD", "GBP"].map((c) => (
                            <option key={c}>{c}</option>
                          ))}
                        </select>
                      </label>
                    )}
                    {askDateOrder && (
                      <label className="field">
                        <span className="field-label">In dates like 03/04/2027</span>
                        <select className="select" value={mapping.dateOrder ?? ""} onChange={(e) => setMapping({ ...mapping, dateOrder: (e.target.value || null) as Mapping["dateOrder"] })}>
                          <option value="">Choose</option>
                          <option value="dmy">The day comes first (3 April)</option>
                          <option value="mdy">The month comes first (4 March)</option>
                        </select>
                      </label>
                    )}
                  </div>
                  {types.length > 0 && (
                    <fieldset className="mt-2">
                      <legend className="field-label">Leave out these line types (totals, transfers to your bank)</legend>
                      <div className="flex flex-wrap gap-x-4 gap-y-1">
                        {types.map((t) => (
                          <label key={t} className="inline-flex items-center gap-1.5 text-[13px]">
                            <input
                              type="checkbox"
                              checked={mapping.skipTypes.includes(t)}
                              onChange={(e) => setMapping({ ...mapping, skipTypes: e.target.checked ? [...mapping.skipTypes, t] : mapping.skipTypes.filter((s) => s !== t) })}
                            />
                            {t}
                          </label>
                        ))}
                      </div>
                    </fieldset>
                  )}
                  {preview && !preview.ok && <Problem text={preview.error} />}
                  {preview?.ok && (
                    <div className="mt-3 text-[13px]" data-testid="payout-preview">
                      <p>
                        <strong>{preview.lines.length} lines</strong>, adding up to {[...sums].map(([c, v]) => money(v, c)).join(" and ")}. Compare this with the
                        platform before you save.
                      </p>
                      <ul className="mt-1 text-ink-3">
                        {preview.lines.slice(0, 5).map((l) => (
                          <li key={l.rowNo} className="[overflow-wrap:anywhere]">
                            {l.code || "no code"} · {money(l.amountMinor, l.currency)}
                            {l.paidOn ? ` · paid ${showDate(l.paidOn)}` : ""}
                            {l.checkIn ? ` · check-in ${showDate(l.checkIn)}` : ""}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </>
              )}
            </>
          )}
          <Problem text={error} />
        </ModalBody>
        <ModalFooter>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => setOpen(false)}>
            {done ? "Close" : "Cancel"}
          </button>
          {done ? (
            <button type="button" className="btn btn-accent btn-sm" onClick={() => { setOpen(false); router.refresh(); }}>
              See payouts
            </button>
          ) : (
            <button type="button" className="btn btn-accent btn-sm" disabled={busy || !preview?.ok} onClick={submit}>
              {busy ? "Saving…" : "Save and compare"}
            </button>
          )}
        </ModalFooter>
      </Modal>
    </>
  );
}

// ── settings ─────────────────────────────────────────────────────────────────

export function MatchingSettingsButton({ lateAfterDays, toleranceIdr, toleranceUsd }: { lateAfterDays: number; toleranceIdr: string; toleranceUsd: string }) {
  const { busy, error, run } = useRun();
  const [open, setOpen] = React.useState(false);
  const [form, setForm] = React.useState({ days: String(lateAfterDays), idr: toleranceIdr, usd: toleranceUsd });
  return (
    <>
      <button type="button" className="btn btn-secondary btn-sm" data-testid="payout-settings-trigger" onClick={() => setOpen(true)}>
        Matching rules
      </button>
      <Modal open={open} onOpenChange={setOpen} size="sm">
        <ModalHeader title="Matching rules" description="They apply to lines nobody has decided yet." onClose={() => setOpen(false)} />
        <ModalBody>
          <label className="field">
            <span className="field-label">Ignore differences up to, IDR</span>
            <input className="input mono" inputMode="decimal" value={form.idr} onChange={(e) => setForm({ ...form, idr: e.target.value })} />
          </label>
          <label className="field">
            <span className="field-label">Ignore differences up to, USD</span>
            <input className="input mono" inputMode="decimal" value={form.usd} onChange={(e) => setForm({ ...form, usd: e.target.value })} />
          </label>
          <label className="field">
            <span className="field-label">Call a payout late this many days after check-out</span>
            <input className="input mono" inputMode="numeric" value={form.days} onChange={(e) => setForm({ ...form, days: e.target.value })} />
          </label>
          <Problem text={error} />
        </ModalBody>
        <ModalFooter>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => setOpen(false)}>Cancel</button>
          <button
            type="button"
            className="btn btn-accent btn-sm"
            disabled={busy}
            onClick={() => run(() => savePayoutSettingsAction({ lateAfterDays: Number(form.days || "x"), toleranceIdr: form.idr, toleranceUsd: form.usd }), () => setOpen(false))}
          >
            {busy ? "Saving…" : "Save"}
          </button>
        </ModalFooter>
      </Modal>
    </>
  );
}

// ── one line ─────────────────────────────────────────────────────────────────

export interface LineChoice {
  id: string;
  title: string;
  state: "ok" | "open" | "accepted" | "ignored";
  linked: boolean;
  suggested: { code: string; text: string } | null;
}

export function ResolveLineButton({ line }: { line: LineChoice }) {
  const { busy, error, run } = useRun();
  const [open, setOpen] = React.useState(false);
  const [note, setNote] = React.useState("");
  const [code, setCode] = React.useState("");
  const close = () => { setOpen(false); setNote(""); setCode(""); };

  if (line.state === "accepted" || line.state === "ignored") {
    return (
      <span className="inline-flex flex-wrap items-center gap-2">
        <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => run(() => decidePayoutLineAction({ lineId: line.id, decision: "reopen" }))}>
          Reopen
        </button>
        <Problem text={error} />
      </span>
    );
  }
  const link = (bookingCode: string) => run(() => linkPayoutLineAction({ lineId: line.id, bookingCode }), close);
  const decide = (decision: "accept" | "ignore") => run(() => decidePayoutLineAction({ lineId: line.id, decision, note }), close);
  return (
    <>
      <button type="button" className={`btn btn-sm ${line.state === "open" ? "btn-secondary" : "btn-ghost"}`} data-testid="payout-line-resolve-trigger" onClick={() => setOpen(true)}>
        {line.state === "open" ? "Resolve" : "Change booking"}
      </button>
      <Modal open={open} onOpenChange={setOpen} size="md">
        <ModalHeader title={line.state === "open" ? "Resolve this line" : "Change booking"} description={line.title} onClose={close} />
        <ModalBody>
          {line.suggested && (
            <div className="card card-pad mb-3">
              <p className="text-[13px] mb-2">Possibly this stay, check before you confirm: {line.suggested.text}</p>
              <button type="button" className="btn btn-accent btn-sm" disabled={busy} onClick={() => link(line.suggested!.code)}>
                Yes, it is this booking
              </button>
            </div>
          )}
          <label className="field">
            <span className="field-label">Link to a booking by its code</span>
            <span className="flex flex-wrap gap-2">
              <input className="input mono flex-1 min-w-[160px]" value={code} onChange={(e) => setCode(e.target.value)} placeholder="Our code or the platform's" />
              <button type="button" className="btn btn-secondary btn-sm" disabled={busy || !code.trim()} onClick={() => link(code)}>Link</button>
            </span>
          </label>
          {line.linked && (
            <button type="button" className="btn btn-ghost btn-sm mb-3" disabled={busy} onClick={() => link("")}>
              Match by the reservation code again
            </button>
          )}
          {line.state === "open" && (
            <label className="field">
              <span className="field-label">Note, needed to accept or to set aside</span>
              <textarea className="input" rows={3} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
            </label>
          )}
          <Problem text={error} />
        </ModalBody>
        <ModalFooter>
          <button type="button" className="btn btn-secondary btn-sm" onClick={close}>Cancel</button>
          {line.state === "open" && (
            <>
              <button type="button" className="btn btn-ghost btn-sm" disabled={busy || note.trim().length < 3} onClick={() => decide("ignore")}>Ignore</button>
              <button type="button" className="btn btn-accent btn-sm" disabled={busy || note.trim().length < 3} onClick={() => decide("accept")}>Accept as it is</button>
            </>
          )}
        </ModalFooter>
      </Modal>
    </>
  );
}

export function WaiveButton({ bookingId, bookingCode }: { bookingId: string; bookingCode: string }) {
  const { busy, error, run } = useRun();
  const [open, setOpen] = React.useState(false);
  const [reason, setReason] = React.useState("");
  return (
    <>
      <button type="button" className="btn btn-ghost btn-sm" data-testid="payout-waive-trigger" onClick={() => setOpen(true)}>Not expected</button>
      <Modal open={open} onOpenChange={setOpen} size="sm">
        <ModalHeader title="No payout expected" description={`${bookingCode} leaves this list. The booking does not change.`} onClose={() => setOpen(false)} />
        <ModalBody>
          <label className="field">
            <span className="field-label">Reason</span>
            <textarea className="input" rows={3} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="The guest paid us directly" />
          </label>
          <Problem text={error} />
        </ModalBody>
        <ModalFooter>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => setOpen(false)}>Cancel</button>
          <button type="button" className="btn btn-accent btn-sm" disabled={busy || reason.trim().length < 3} onClick={() => run(() => waiveExpectedPayoutAction({ bookingId, reason }), () => setOpen(false))}>
            Remove from list
          </button>
        </ModalFooter>
      </Modal>
    </>
  );
}

