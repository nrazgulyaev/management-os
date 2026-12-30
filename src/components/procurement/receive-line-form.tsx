"use client";

import { useTransition, useState } from "react";
import { StateDot } from "@/components/dashboard/work-page";
import { receivePurchaseOrderLineAction } from "@/features/procurement/actions";

interface Option {
  id: string;
  label: string;
}

export function ReceiveLineForm({
  poId,
  lineId,
  outstanding,
  unit,
  locations,
  toVillas,
}: {
  poId: string;
  lineId: string;
  outstanding: number;
  unit: string;
  locations: Option[];
  /** The line was bought for named villas, so it can go straight there. */
  toVillas: boolean;
}) {
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [qty, setQty] = useState(String(outstanding));
  const [locationId, setLocationId] = useState("");

  if (outstanding <= 0) {
    return <StateDot tone="ok">All here</StateDot>;
  }
  const submit = () => {
    setError(null);
    startTransition(async () => {
      const fd = new FormData();
      fd.set("purchaseOrderId", poId);
      fd.set("lineId", lineId);
      fd.set("receivedQuantity", qty);
      fd.set("toLocationId", locationId);
      const res = await receivePurchaseOrderLineAction(null, fd);
      if (!res.ok) setError(res.error);
    });
  };

  return (
    <div className="took">
      <input
        type="number"
        min={0.001}
        step={0.001}
        value={qty}
        onChange={(e) => setQty(e.target.value)}
        aria-label={`How many ${unit} arrived`}
        className="input"
      />
      <select
        value={locationId}
        onChange={(e) => setLocationId(e.target.value)}
        aria-label="Where it goes"
        className="select"
      >
        <option value="">{toVillas ? "To the villas" : "To the store"}</option>
        {locations.map((l) => (
          <option key={l.id} value={l.id}>{l.label}</option>
        ))}
      </select>
      <button type="button" className="btn btn-secondary" disabled={pending} onClick={submit}>
        {pending ? "Saving…" : "Put in stock"}
      </button>
      {error && <small className="text-danger">{error}</small>}
    </div>
  );
}
