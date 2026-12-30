"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { EntityModal } from "@/components/forms/entity-modal";
import { askConfirm } from "@/components/ui/ask";
import { createPurchaseOrderFromRequestAction } from "@/features/procurement/actions";
import { attachReceiptAction, changePurchaseLineAction, payPurchaseOrderAction, receiptLinkAction, receiptUploadAction, savePurchaseLimitAction, undoPaymentAction } from "@/features/procurement/pay-actions";
import { PAYS, PAYS_KEYS, type PurchasePays } from "@/features/procurement/purchase-pure";
import type { ActionResult } from "@/features/projects/actions";
import { formatMoneyMinor } from "@/lib/money";
import { toMinor } from "./price-add";

const plain = (minor: string | null) => (minor === null ? "" : (Number(minor) / 100).toLocaleString("en-US", { useGrouping: true, maximumFractionDigits: 2 }));

function Note({ error }: { error: string | null }) {
  return error ? (
    <p className="buy-note" role="alert" data-bad>
      {error}
    </p>
  ) : null;
}

/** Quantity and price in place, saved when the field is left. */
export function LineEditor({ kind, lineId, name, unit, quantity, priceMinor, currency }: { kind: "request" | "order"; lineId: string; name: string; unit: string; quantity: number; priceMinor: string | null; currency: string }) {
  const router = useRouter();
  const [pending, start] = React.useTransition();
  const [error, setError] = React.useState<string | null>(null);
  const [q, setQ] = React.useState(String(quantity));
  const [p, setP] = React.useState(plain(priceMinor));
  const save = (nextQ: string, nextP: string) => {
    const number = Number(nextQ.replace(",", "."));
    const minor = toMinor(nextP);
    if (!Number.isFinite(number) || nextQ.trim() === "" || number < 0 || (nextP.trim() !== "" && minor === "")) return setError("Check the number and the price.");
    if (number === quantity && minor === (priceMinor ?? "")) return setError(null);
    start(async () => {
      const r = await changePurchaseLineAction({ kind, lineId, quantity: number, priceMinor: minor });
      setError(r.ok ? null : r.error);
      router.refresh();
    });
  };
  return (
    <div className="line-edit" aria-busy={pending}>
      <label>
        <input className="input" inputMode="decimal" aria-label={`${name}: how many`} value={q} onChange={(e) => setQ(e.target.value)} onBlur={() => Number(q) !== 0 && save(q, p)} />
        <span>{unit}</span>
      </label>
      <label>
        <span>{currency}</span>
        <input className="input" inputMode="decimal" aria-label={`${name}: price for one`} placeholder="price for one" data-price value={p} onChange={(e) => setP(e.target.value)} onBlur={() => save(q, p)} />
      </label>
      <button
        type="button"
        className="btn btn-ghost btn-sm"
        disabled={pending}
        onClick={async () => {
          if (await askConfirm(`Take "${name}" off the list?`, "Take off")) save("0", p);
        }}
      >
        Remove
      </button>
      <Note error={error} />
    </div>
  );
}

interface OrderLine {
  id: string;
  name: string;
  quantity: number;
  unit: string;
  /** Cheapest first. */
  offers: { supplierId: string; priceMinor: string }[];
}

/** An approved request goes to one or several suppliers: each line can have its own. */
export function OrderFromRequest({ requestId, lines, suppliers, currency, supplierId }: { requestId: string; lines: OrderLine[]; suppliers: { id: string; label: string }[]; currency: string; supplierId: string | null }) {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [pending, start] = React.useTransition();
  const [error, setError] = React.useState<string | null>(null);
  const [chosen, setChosen] = React.useState<Record<string, string>>(() => Object.fromEntries(lines.map((l) => [l.id, l.offers[0]?.supplierId ?? supplierId ?? ""])));
  const count = new Set(Object.values(chosen)).size;
  return (
    <>
      <button type="button" className="btn btn-accent" onClick={() => setOpen(true)}>
        Choose suppliers and order
      </button>
      <EntityModal open={open} onClose={() => setOpen(false)} title="Who do we order from?" description="The cheapest known price is chosen already. Every supplier gets an order of their own." size="lg">
        <div className="pick-all">
          <label>
            <span>Everything from one supplier</span>
            <select className="select" value={count === 1 ? Object.values(chosen)[0] : "mixed"} onChange={(e) => setChosen(Object.fromEntries(lines.map((l) => [l.id, e.target.value])))}>
              {count !== 1 && <option value="mixed" disabled>Different suppliers</option>}
              <option value="">Not decided</option>
              {suppliers.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
            </select>
          </label>
        </div>
        <ul className="pick-lines">
          {lines.map((l) => (
            <li key={l.id}>
              <div>
                <b>{l.name}</b>
                <small>{l.quantity.toLocaleString("en-GB")} {l.unit}</small>
              </div>
              <select className="select" aria-label={`Supplier for ${l.name}`} value={chosen[l.id]} onChange={(e) => setChosen({ ...chosen, [l.id]: e.target.value })}>
                <option value="">Not decided</option>
                {suppliers.map((s) => {
                  const offer = l.offers.find((o) => o.supplierId === s.id);
                  return <option key={s.id} value={s.id}>{s.label}{offer ? `, ${formatMoneyMinor(BigInt(offer.priceMinor), currency)}` : ""}</option>;
                })}
              </select>
            </li>
          ))}
        </ul>
        <div className="buy-foot">
          <Note error={error} />
          <button
            type="button"
            className="btn btn-accent"
            disabled={pending}
            onClick={() =>
              start(async () => {
                const f = new FormData();
                f.set("id", requestId);
                for (const [id, s] of Object.entries(chosen)) f.set(`supplier:${id}`, s);
                const r = await createPurchaseOrderFromRequestAction(null, f);
                if (!r.ok) return setError(r.error);
                router.push(r.redirectTo ?? "/dashboard/procurement/orders");
              })
            }
          >
            {count === 1 ? "Write the order" : `Write ${count} orders`}
          </button>
        </div>
      </EntityModal>
    </>
  );
}

/** Sends the photo of the receipt to the private store; returns where it lies. */
async function upload(orderId: string, file: File): Promise<{ path: string } | { error: string }> {
  if (file.size > 15 * 1024 * 1024) return { error: "The file is larger than 15 MB." };
  const to = await receiptUploadAction(orderId, file.name, file.type);
  if (!to.ok) return { error: to.error };
  const sent = await fetch(to.url, { method: "PUT", headers: { "content-type": file.type }, body: file }).catch(() => null);
  return sent?.ok ? { path: to.path } : { error: "The receipt was not sent. Check the internet and try again." };
}

const ACCEPT = "image/jpeg,image/png,image/webp,image/heic,application/pdf";

export function PayOrder({ orderId, totalMinor, currency, today, pays, projectId, projects, villas }: { orderId: string; totalMinor: string | null; currency: string; today: string; pays: PurchasePays | null; projectId: string | null; projects: { id: string; label: string }[]; villas: boolean }) {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [pending, start] = React.useTransition();
  const [error, setError] = React.useState<string | null>(null);
  const [who, setWho] = React.useState<PurchasePays | "">(pays ?? "");
  const [sum, setSum] = React.useState(plain(totalMinor));
  const diff = toMinor(sum) === "" || totalMinor === null ? 0n : BigInt(toMinor(sum)) - BigInt(totalMinor);
  return (
    <>
      <button type="button" className="btn btn-accent" onClick={() => setOpen(true)}>
        Record the payment
      </button>
      <EntityModal open={open} onClose={() => setOpen(false)} title="Payment" size="md">
        <form
          className="buy-form"
          onSubmit={(e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            const file = f.get("receipt");
            f.delete("receipt");
            f.set("paidMinor", toMinor(sum));
            f.set("orderId", orderId);
            start(async () => {
              setError(null);
              if (file instanceof File && file.size > 0) {
                const sent = await upload(orderId, file);
                if ("error" in sent) return setError(sent.error);
                f.set("receiptPath", sent.path);
                f.set("receiptName", file.name);
              }
              const r = await payPurchaseOrderAction(null, f);
              if (!r.ok) return setError(r.error);
              setOpen(false);
              router.refresh();
            });
          }}
        >
          <label>
            <span>Paid, {currency}</span>
            <input className="input" inputMode="decimal" required value={sum} onChange={(e) => setSum(e.target.value)} />
            {diff !== 0n && <small data-bad={diff > 0n || undefined}>{formatMoneyMinor(diff < 0n ? -diff : diff, currency)} {diff > 0n ? "more" : "less"} than ordered</small>}
          </label>
          <label>
            <span>Date</span>
            <input className="input" type="date" name="paidOn" required max={today} defaultValue={today} />
          </label>
          <label>
            <span>How</span>
            <select className="select" name="method" defaultValue="transfer">
              <option value="transfer">Bank transfer</option>
              <option value="cash">Cash</option>
              <option value="card">Card</option>
              <option value="other">Another way</option>
            </select>
          </label>
          <label>
            <span>Photo of the receipt</span>
            <input className="input" type="file" name="receipt" accept={ACCEPT} />
          </label>
          <fieldset data-wide>
            <legend>Who bears this cost</legend>
            {PAYS_KEYS.map((k) => (
              <label key={k} data-on={who === k || undefined}>
                <input type="radio" name="pays" value={k} required checked={who === k} onChange={() => setWho(k)} />
                <b>{PAYS[k].label}</b>
                <small>{PAYS[k].hint}</small>
              </label>
            ))}
          </fieldset>
          {who === "owner" && !villas && <p className="buy-note" data-wide data-bad>This order does not say which villa it is for, so no owner can be billed.</p>}
          {who === "shared" && !projectId && (
            <label data-wide>
              <span>Complex</span>
              <select className="select" name="projectId" required defaultValue={projects.length === 1 ? projects[0]!.id : ""}>
                <option value="" disabled>Choose</option>
                {projects.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
              </select>
            </label>
          )}
          <div className="buy-foot" data-wide>
            <Note error={error} />
            <button className="btn btn-accent" disabled={pending}>{pending ? "Saving" : "Save the payment"}</button>
          </div>
        </form>
      </EntityModal>
    </>
  );
}

export function PaidActions({ orderId, receipt, canUndo, canWrite }: { orderId: string; receipt: string | null; canUndo: boolean; canWrite: boolean }) {
  const router = useRouter();
  const [pending, start] = React.useTransition();
  const [error, setError] = React.useState<string | null>(null);
  const done = (r: ActionResult) => (r.ok ? router.refresh() : setError(r.error));
  return (
    <div className="buy-foot">
      <Note error={error} />
      {receipt && (
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          disabled={pending}
          onClick={() => {
            // Opened at once: a window opened after waiting is blocked by the browser.
            const tab = window.open("", "_blank");
            start(async () => {
              const r = await receiptLinkAction(orderId);
              if (r.ok && tab) tab.location.href = r.url;
              else tab?.close();
              if (!r.ok) setError(r.error);
            });
          }}
        >
          Open the receipt
        </button>
      )}
      {canWrite && (
        <label className="btn btn-ghost btn-sm file-btn">
          {receipt ? "Replace the receipt" : "Add the receipt"}
          <input
            type="file"
            accept={ACCEPT}
            disabled={pending}
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file)
                start(async () => {
                  setError(null);
                  const sent = await upload(orderId, file);
                  if ("error" in sent) return setError(sent.error);
                  done(await attachReceiptAction(orderId, sent.path, file.name));
                });
            }}
          />
        </label>
      )}
      {canUndo && (
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          disabled={pending}
          onClick={async () => {
            if (await askConfirm("Take this payment back? The costs it added for the owners are cancelled too.", "Take back", { danger: true })) start(async () => done(await undoPaymentAction(orderId)));
          }}
        >
          Entered by mistake
        </button>
      )}
    </div>
  );
}

export function LimitButton({ amountMinor, currency }: { amountMinor: string | null; currency: string }) {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [pending, start] = React.useTransition();
  const [error, setError] = React.useState<string | null>(null);
  return (
    <>
      <button type="button" className="btn btn-ghost btn-sm" onClick={() => setOpen(true)}>
        {amountMinor === null ? "Set a limit" : "Change the limit"}
      </button>
      <EntityModal open={open} onClose={() => setOpen(false)} title="Purchase limit" description="Up to this sum the manager buys without asking. Above it somebody other than the buyer has to say yes." size="sm">
        <form
          className="buy-form"
          onSubmit={(e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            const text = String(f.get("sum"));
            if (text.trim() !== "" && toMinor(text) === "") return setError("Write the sum in figures.");
            f.set("amountMinor", toMinor(text));
            f.delete("sum");
            start(async () => {
              const r = await savePurchaseLimitAction(null, f);
              if (!r.ok) return setError(r.error);
              setOpen(false);
              router.refresh();
            });
          }}
        >
          <label>
            <span>Sum</span>
            <input className="input" name="sum" inputMode="decimal" defaultValue={plain(amountMinor)} placeholder="5 000 000" />
            <small>Empty: every purchase needs a yes.</small>
          </label>
          <label>
            <span>Currency</span>
            <select className="select" name="currency" defaultValue={currency}>{["IDR", "USD"].map((c) => <option key={c}>{c}</option>)}</select>
          </label>
          <div className="buy-foot" data-wide>
            <Note error={error} />
            <button className="btn btn-accent" disabled={pending}>Save</button>
          </div>
        </form>
      </EntityModal>
    </>
  );
}
