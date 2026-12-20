"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { inputCls } from "@/components/admin/form-shell";
import { addClosedDayAction, removeClosedDayAction } from "@/lib/development/server/sales/deal-room-actions";
import { formatDate } from "@/lib/utils";

/** Company closed days on top of national holidays (e.g. Galungan, Kuningan). */
export function ClosedDaysEditor({ days }: { days: Array<{ date: string; name: string }> }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [date, setDate] = useState("");
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);

  const run = (fn: () => Promise<{ ok: boolean; error?: string }>, after?: () => void) => {
    setError(null);
    startTransition(async () => {
      const r = await fn();
      if (!r.ok) setError(r.error ?? "Something went wrong.");
      else after?.();
      router.refresh();
    });
  };

  return (
    <section className="card px-5 py-4 flex flex-col gap-3 max-w-[720px]">
      <div className="flex flex-col gap-1">
        <span className="label">Company closed days</span>
        <p className="text-[12px] text-ink-3 leading-snug">
          National holidays and cuti bersama (2026–2027) are built in. Add days your team, notary or banks are
          closed on top of those — e.g. Galungan and Kuningan in Bali — and every countdown skips them.
        </p>
      </div>
      {days.length ? (
        <ul className="flex flex-wrap gap-2">
          {days.map((d) => (
            <li key={d.date} className="inline-flex items-center gap-1.5 rounded-full border border-line-soft pl-3 pr-1.5 py-1 text-[12px]">
              <span className="font-mono text-ink-3">{formatDate(d.date, "short")}</span>
              <span className="text-ink">{d.name}</span>
              <button
                type="button"
                aria-label={`Remove ${d.name}`}
                disabled={pending}
                onClick={() => run(() => removeClosedDayAction({ date: d.date }))}
                className="rounded-full p-0.5 text-ink-3 hover:text-danger"
              >
                <X className="w-3 h-3" strokeWidth={2} />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <input type="date" className={`${inputCls} w-[160px]`} value={date} onChange={(e) => setDate(e.target.value)} aria-label="Closed date" />
        <input
          className={`${inputCls} flex-1 min-w-[180px]`}
          placeholder="Name, e.g. Galungan"
          value={name}
          maxLength={80}
          onChange={(e) => setName(e.target.value)}
        />
        <Button
          size="sm"
          disabled={pending || !date || name.trim().length < 2}
          onClick={() => run(() => addClosedDayAction({ date, name: name.trim() }), () => { setDate(""); setName(""); })}
        >
          Add day
        </Button>
      </div>
      {error ? <p className="text-sm text-danger" role="alert">{error}</p> : null}
    </section>
  );
}
