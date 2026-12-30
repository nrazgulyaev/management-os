"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { EntityModal } from "@/components/forms/entity-modal";
import { saveSupplierPriceAction, type Result } from "@/features/procurement/equipment-actions";
import { parseMoneyToMinor } from "@/lib/money";

interface Option {
  id: string;
  label: string;
}

const CURRENCIES = ["IDR", "USD", "EUR", "AUD", "SGD"];

/** "1 250 000" as the sum in hundredths; empty when it cannot be read. In Indonesia "250.000" is 250 thousand. */
export function toMinor(text: string): string {
  try {
    const plain = text.replace(/[\sA-Za-z]/g, "");
    return plain === "" ? "" : parseMoneyToMinor(/^\d{1,3}(\.\d{3})+(,\d{1,2})?$/.test(plain) ? plain.replace(/\./g, "") : plain).toString();
  } catch {
    return "";
  }
}

export function PriceAddButton({ items, suppliers }: { items: Option[]; suppliers: Option[] }) {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [pending, start] = React.useTransition();
  const [result, setResult] = React.useState<Result | null>(null);
  return (
    <>
      <button type="button" className="btn btn-accent" data-testid="supplier-price-add-trigger" onClick={() => setOpen(true)}>
        Add a price
      </button>
      <EntityModal open={open} onClose={() => setOpen(false)} title="Add a price" size="md">
        <form
          className="buy-form"
          onSubmit={(e) => {
            e.preventDefault();
            const form = e.currentTarget;
            const f = new FormData(form);
            f.set("priceMinor", toMinor(String(f.get("price"))));
            f.delete("price");
            start(async () => {
              const r = await saveSupplierPriceAction(null, f);
              setResult(r);
              if (!r.ok) return;
              // The supplier stays chosen: their price list is usually entered in one go.
              (form.elements.namedItem("price") as HTMLInputElement).value = "";
              (form.elements.namedItem("itemId") as HTMLSelectElement).value = "";
              (form.elements.namedItem("itemId") as HTMLSelectElement).focus();
              router.refresh();
            });
          }}
        >
          <label data-wide>
            <span>Supplier</span>
            <select className="select" name="supplierId" required defaultValue="">
              <option value="" disabled>Choose</option>
              {suppliers.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
            </select>
          </label>
          <label data-wide>
            <span>What</span>
            <select className="select" name="itemId" required defaultValue="">
              <option value="" disabled>Choose</option>
              {items.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
            </select>
          </label>
          <label>
            <span>Price for one</span>
            <input className="input" name="price" inputMode="decimal" required placeholder="250 000" />
          </label>
          <label>
            <span>Currency</span>
            <select className="select" name="currency">{CURRENCIES.map((c) => <option key={c}>{c}</option>)}</select>
          </label>
          <label>
            <span>Delivery, days</span>
            <input className="input" name="deliveryDays" type="number" min={0} max={365} />
          </label>
          <label>
            <span>Note</span>
            <input className="input" name="note" maxLength={300} placeholder="from 20 pieces" />
          </label>
          <div className="buy-foot" data-wide>
            {result && <p className="buy-note" role={result.ok ? "status" : "alert"} data-bad={!result.ok || undefined}>{result.ok ? "Saved. Add the next one or close the window." : result.error}</p>}
            <button className="btn btn-accent" disabled={pending}>Save the price</button>
          </div>
        </form>
      </EntityModal>
    </>
  );
}
