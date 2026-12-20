"use client";

import { useState, useTransition } from "react";
import { setSalesDigestOptIn } from "@/lib/development/server/sales/my-day-actions";

export function DigestToggle({ initial }: { initial: boolean }) {
  const [on, setOn] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  function change(next: boolean) {
    setError(null);
    setOn(next);
    start(async () => {
      const r = await setSalesDigestOptIn(next);
      if (!r.ok) { setOn(!next); setError(r.error ?? "Could not save."); }
    });
  }

  return (
    <div className="mb-4">
      <label className="inline-flex items-center gap-2 text-[13px] text-ink-2 cursor-pointer">
        <input type="checkbox" checked={on} disabled={pending} onChange={(e) => change(e.target.checked)} />
        Send me a morning summary at 08:00 Bali time
      </label>
      <span className="text-[12px] text-ink-3 ml-2">(in-app notification, only on days something is open)</span>
      {error && <div className="text-xs text-danger mt-1">{error}</div>}
    </div>
  );
}
