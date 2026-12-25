"use client";

import { humanize } from "@/lib/display";
import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Check, Copy, Link2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { HandoffBadge } from "@/components/dashboard/primitives";
import { EntityModal } from "@/components/forms/entity-modal";
import { Field, inputCls, selectCls, textareaCls } from "@/components/admin/form-shell";
import {
  OFFER_VALIDITY_DAYS,
  UNIT_SALE_STATUSES,
  UNIT_SALE_STATUS_LABEL,
  formatUsdMinor,
  isOfferable,
  type UnitSaleStatus,
} from "@/lib/development/sales/unit-board-pure";
import {
  createOfferAction,
  holdUnitsAction,
  revokeOfferAction,
  setUnitsReleaseAction,
} from "@/lib/development/server/sales/unit-board-actions";
import type { BoardUnit, OfferRow, SchemeOption } from "@/lib/development/server/sales/unit-board";

const TONE: Record<UnitSaleStatus, "ok" | "warn" | "info" | "gold" | "ink" | "soft"> = {
  available: "ok",
  on_hold: "warn",
  reserved: "info",
  under_contract: "gold",
  sold: "ink",
  not_released: "soft",
};

const TILE: Record<UnitSaleStatus, string> = {
  available: "border-l-success",
  on_hold: "border-l-warning",
  reserved: "border-l-info",
  under_contract: "border-l-accent",
  sold: "border-l-ink",
  not_released: "border-l-line-strong opacity-70",
};

function CopyButton({ value }: { value: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <Button
      type="button"
      variant="secondary"
      size="sm"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value);
          setCopied(true);
          setTimeout(() => setCopied(false), 2000);
        } catch {
          /* clipboard denied */
        }
      }}
    >
      {copied ? <Check className="w-4 h-4" strokeWidth={1.75} /> : <Copy className="w-4 h-4" strokeWidth={1.75} />}
      {copied ? "Copied" : "Copy link"}
    </Button>
  );
}

function OfferModal({
  unit,
  schemes,
  offerBaseUrl,
  onClose,
}: {
  unit: BoardUnit;
  schemes: SchemeOption[];
  offerBaseUrl: string;
  onClose: () => void;
}) {
  const router = useRouter();
  const usable = schemes.filter((s) => s.projectId === null || s.projectId === unit.projectId);
  const [picked, setPicked] = useState<string[]>(usable[0] ? [usable[0].id] : []);
  const [buyerName, setBuyerName] = useState("");
  const [note, setNote] = useState("");
  const [validDays, setValidDays] = useState<number>(7);
  const [error, setError] = useState<string | null>(null);
  const [url, setUrl] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const submit = () => {
    setError(null);
    startTransition(async () => {
      const r = await createOfferAction({ villaId: unit.id, schemeIds: picked, buyerName, note, validDays });
      if (!r.ok) return setError(r.error);
      setUrl(`${offerBaseUrl}/offer/${r.token}`);
      router.refresh();
    });
  };

  return (
    <EntityModal
      open
      onClose={onClose}
      title={url ? "Offer link ready" : `Offer link · ${unit.name ?? unit.unitCode}`}
      description={
        url
          ? "Send this link to the buyer. It shows the locked price and the payment plans you picked, and stops working when it expires or you revoke it."
          : `Price locked at ${formatUsdMinor(unit.priceUsdMinor)}. The buyer can switch between the payment plans you pick.`
      }
      size="md"
    >
      <div className="px-5 md:px-6 py-5 flex flex-col gap-4">
        {url ? (
          <div className="flex items-center gap-2">
            <input readOnly value={url} className={`${inputCls} font-mono text-xs flex-1`} onFocus={(e) => e.currentTarget.select()} />
            <CopyButton value={url} />
          </div>
        ) : usable.length === 0 ? (
          <p className="text-sm text-ink-2">
            No active payment plans for this project yet. Create one in Contracts → Contract templates first.
          </p>
        ) : (
          <>
            <Field label="Payment plans to show">
              <div className="flex flex-col gap-1.5">
                {usable.map((s) => (
                  <label key={s.id} className="flex items-center gap-2 text-sm text-ink">
                    <input
                      type="checkbox"
                      checked={picked.includes(s.id)}
                      onChange={(e) =>
                        setPicked((p) => (e.target.checked ? [...p, s.id].slice(0, 4) : p.filter((x) => x !== s.id)))
                      }
                    />
                    {s.name}
                    {s.projectId === null ? <span className="text-ink-3 text-xs">· company-wide</span> : null}
                  </label>
                ))}
              </div>
            </Field>
            <Field label="Buyer name (optional)">
              <input className={inputCls} value={buyerName} maxLength={120} onChange={(e) => setBuyerName(e.target.value)} />
            </Field>
            <Field label="Personal note (optional)">
              <textarea className={textareaCls} rows={3} value={note} maxLength={600} onChange={(e) => setNote(e.target.value)} />
            </Field>
            <Field label="Valid for">
              <select className={selectCls} value={validDays} onChange={(e) => setValidDays(Number(e.target.value))}>
                {OFFER_VALIDITY_DAYS.map((d) => (
                  <option key={d} value={d}>
                    {d} days
                  </option>
                ))}
              </select>
            </Field>
            {error ? <p className="text-sm text-danger">{error}</p> : null}
            <div className="flex justify-end gap-2">
              <Button type="button" variant="ghost" onClick={onClose}>
                Cancel
              </Button>
              <Button type="button" onClick={submit} disabled={pending || picked.length === 0}>
                <Link2 className="w-4 h-4" strokeWidth={1.75} />
                {pending ? "Creating…" : "Create offer link"}
              </Button>
            </div>
          </>
        )}
      </div>
    </EntityModal>
  );
}

export function UnitBoardClient({
  units,
  schemes,
  offers,
  offerBaseUrl,
}: {
  units: BoardUnit[];
  schemes: SchemeOption[];
  offers: OfferRow[];
  offerBaseUrl: string;
}) {
  const router = useRouter();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [filter, setFilter] = useState<UnitSaleStatus | "all">("all");
  const [holdDays, setHoldDays] = useState(7);
  const [holdNote, setHoldNote] = useState("");
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [offerUnit, setOfferUnit] = useState<BoardUnit | null>(null);
  const [pending, startTransition] = useTransition();

  const counts = useMemo(() => {
    const c = Object.fromEntries(UNIT_SALE_STATUSES.map((s) => [s, 0])) as Record<UnitSaleStatus, number>;
    for (const u of units) c[u.status] += 1;
    return c;
  }, [units]);
  const shown = filter === "all" ? units : units.filter((u) => u.status === filter);
  const byProject = useMemo(() => {
    const m = new Map<string, BoardUnit[]>();
    for (const u of shown) m.set(u.projectName, [...(m.get(u.projectName) ?? []), u]);
    return [...m.entries()];
  }, [shown]);

  const toggle = (id: string) =>
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  const run = (fn: () => Promise<{ ok: true; updated: number } | { ok: false; error: string }>, done: string) =>
    startTransition(async () => {
      const r = await fn();
      setMessage(r.ok ? { ok: true, text: `${done}: ${r.updated} unit(s).` } : { ok: false, text: r.error });
      if (r.ok) {
        setSelected(new Set());
        router.refresh();
      }
    });
  const villaIds = [...selected];

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => setFilter("all")}
          className={`text-[12px] px-2.5 py-1 rounded-full border ${filter === "all" ? "border-accent text-ink" : "border-line-soft text-ink-3"}`}
        >
          All · {units.length}
        </button>
        {UNIT_SALE_STATUSES.map((s) => (
          <button
            key={s}
            type="button"
            onClick={() => setFilter(s)}
            className={`text-[12px] px-2.5 py-1 rounded-full border ${filter === s ? "border-accent text-ink" : "border-line-soft text-ink-3"}`}
          >
            {UNIT_SALE_STATUS_LABEL[s]} · {counts[s]}
          </button>
        ))}
      </div>

      {selected.size > 0 ? (
        <div className="sticky top-2 z-10 flex flex-wrap items-center gap-2 rounded-md border border-line-soft bg-surface px-4 py-3 shadow-sm">
          <span className="text-sm text-ink mr-2">{selected.size} selected</span>
          <Button size="sm" variant="secondary" disabled={pending} onClick={() => run(() => setUnitsReleaseAction({ villaIds, releaseStatus: "released" }), "Released")}>
            Release for sale
          </Button>
          <Button size="sm" variant="secondary" disabled={pending} onClick={() => run(() => setUnitsReleaseAction({ villaIds, releaseStatus: "not_released" }), "Marked not released")}>
            Not released
          </Button>
          <span className="flex items-center gap-1.5">
            <select className={`${selectCls} h-8`} value={holdDays} onChange={(e) => setHoldDays(Number(e.target.value))}>
              {[1, 3, 7, 14, 30].map((d) => (
                <option key={d} value={d}>
                  {d} d
                </option>
              ))}
            </select>
            <input className={`${inputCls} h-8 w-44`} placeholder="Hold note (who for)" value={holdNote} maxLength={300} onChange={(e) => setHoldNote(e.target.value)} />
            <Button size="sm" variant="secondary" disabled={pending} onClick={() => run(() => holdUnitsAction({ villaIds, days: holdDays, note: holdNote }), "On hold")}>
              Hold
            </Button>
          </span>
          <Button size="sm" variant="ghost" disabled={pending} onClick={() => run(() => holdUnitsAction({ villaIds, days: 0 }), "Hold cleared")}>
            Clear hold
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setSelected(new Set())}>
            Cancel
          </Button>
        </div>
      ) : null}
      {message ? <p className={`text-sm ${message.ok ? "text-ink-2" : "text-danger"}`}>{message.text}</p> : null}

      {byProject.length === 0 ? (
        <p className="text-sm text-ink-3">No units match this filter.</p>
      ) : (
        byProject.map(([project, list]) => (
          <section key={project} className="flex flex-col gap-2.5">
            <div className="label">{project}</div>
            <div className="grid gap-2.5 grid-cols-[repeat(auto-fill,minmax(190px,1fr))]">
              {list.map((u) => (
                <div
                  key={u.id}
                  className={`rounded-md border border-line-soft border-l-4 ${TILE[u.status]} bg-surface px-3 py-2.5 flex flex-col gap-1.5 ${selected.has(u.id) ? "ring-2 ring-ink/40" : ""}`}
                  data-testid="unit-tile"
                >
                  <div className="flex items-start justify-between gap-2">
                    <label className="flex items-center gap-2 text-sm font-medium text-ink cursor-pointer">
                      <input type="checkbox" checked={selected.has(u.id)} onChange={() => toggle(u.id)} aria-label={`Select ${u.unitCode}`} />
                      {u.unitCode}
                    </label>
                    <HandoffBadge tone={TONE[u.status]}>{UNIT_SALE_STATUS_LABEL[u.status]}</HandoffBadge>
                  </div>
                  <div className="text-[12px] text-ink-3 leading-snug">
                    {[u.unitType, u.bedrooms ? `${u.bedrooms} BR` : null, u.builtAreaSqm ? `${u.builtAreaSqm} m²` : null]
                      .filter(Boolean)
                      .join(" · ") || u.name || "—"}
                  </div>
                  <div className="text-sm text-ink font-medium">{formatUsdMinor(u.priceUsdMinor)}</div>
                  {u.buyerName && (u.status === "reserved" || u.status === "under_contract" || u.status === "sold") ? (
                    <div className="text-[12px] text-ink-2">Buyer: {u.buyerName}</div>
                  ) : null}
                  {u.status === "on_hold" ? (
                    <div className="text-[12px] text-ink-2">
                      Hold till {u.holdUntil?.slice(0, 10)}
                      {u.holdNote ? ` · ${u.holdNote}` : ""}
                    </div>
                  ) : null}
                  <div className="flex items-center justify-between gap-2 pt-0.5">
                    <span className="text-[11px] text-ink-3">
                      {u.activeOffers > 0 ? `${u.activeOffers} offer(s) · ${u.offerViews} view(s)` : ""}
                    </span>
                    {isOfferable(u.status) ? (
                      <button type="button" className="text-[12px] text-ink underline underline-offset-2" onClick={() => setOfferUnit(u)}>
                        Offer link
                      </button>
                    ) : null}
                  </div>
                </div>
              ))}
            </div>
          </section>
        ))
      )}

      <section className="flex flex-col gap-2">
        <div className="label">Offer links ({offers.length})</div>
        {offers.length === 0 ? (
          <p className="text-sm text-ink-3">No offer links yet. Use “Offer link” on an available unit.</p>
        ) : (
          <div className="overflow-x-auto rounded-md border border-line-soft">
            <table className="data">
              <thead>
                <tr>
                  <th scope="col">Unit</th>
                  <th scope="col">Buyer</th>
                  <th scope="col" className="num">Price</th>
                  <th scope="col">Valid until</th>
                  <th scope="col" className="num">Views</th>
                  <th scope="col">Last viewed</th>
                  <th scope="col">Status</th>
                  <th scope="col" aria-label="Actions" />
                </tr>
              </thead>
              <tbody>
                {offers.map((o) => (
                  <tr key={o.id}>
                    <td className="text-xs">
                      {o.unitLabel}
                      <div className="text-ink-3">{o.projectName}</div>
                    </td>
                    <td className="text-xs">{o.buyerName ?? "—"}</td>
                    <td className="num mono text-xs">{formatUsdMinor(o.priceUsdMinor)}</td>
                    <td className="text-xs">{o.validUntil.slice(0, 10)}</td>
                    <td className="num mono text-xs">{o.viewCount}</td>
                    <td className="text-xs text-ink-3">{o.lastViewedAt ? o.lastViewedAt.slice(0, 16) : "not opened"}</td>
                    <td>
                      <HandoffBadge tone={o.state === "active" ? "ok" : "soft"}>{humanize(o.state)}</HandoffBadge>
                    </td>
                    <td className="text-right whitespace-nowrap">
                      {o.state === "active" ? (
                        <span className="inline-flex gap-2">
                          <CopyButton value={`${offerBaseUrl}/offer/${o.token}`} />
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={pending}
                            onClick={() =>
                              startTransition(async () => {
                                const r = await revokeOfferAction({ offerId: o.id });
                                if (r.ok) router.refresh();
                                else setMessage({ ok: false, text: r.error });
                              })
                            }
                          >
                            Revoke
                          </Button>
                        </span>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {offerUnit ? (
        <OfferModal unit={offerUnit} schemes={schemes} offerBaseUrl={offerBaseUrl} onClose={() => setOfferUnit(null)} />
      ) : null}
    </div>
  );
}
