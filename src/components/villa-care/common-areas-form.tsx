"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { saveCommonAreasAction } from "@/features/villa-care/actions";
import { COMMON_RHYTHMS } from "@/features/villa-care/common-areas-pure";

/** How often the paths, gates and other shared places of each complex are cleaned. */
export function CommonAreasForm({ complexes }: { complexes: { id: string; name: string; everyDays: number }[] }) {
  const router = useRouter();
  const [rows, setRows] = React.useState(complexes);
  const [said, setSaid] = React.useState<{ ok: boolean; text: string } | null>(null);
  const [busy, start] = React.useTransition();
  return (
    <form
      className="care-form"
      onSubmit={(e) => {
        e.preventDefault();
        setSaid(null);
        start(async () => {
          const res = await saveCommonAreasAction({ complexes: rows.map(({ id, everyDays }) => ({ id, everyDays })) }).catch(() => ({ ok: false as const, error: "That did not work. Try again." }));
          setSaid(res.ok ? { ok: true, text: "Saved. It works from tomorrow." } : { ok: false, text: res.error });
          if (res.ok) router.refresh();
        });
      }}
    >
      <div className="care-commons">
        {rows.map((c) => (
          <label key={c.id}>
            <b>{c.name}</b>
            <select value={c.everyDays} onChange={(e) => setRows((all) => all.map((r) => (r.id === c.id ? { ...r, everyDays: Number(e.target.value) } : r)))}>
              {!COMMON_RHYTHMS.some((r) => r.days === c.everyDays) && <option value={c.everyDays}>{`Every ${c.everyDays} days`}</option>}
              {COMMON_RHYTHMS.map((r) => (
                <option key={r.days} value={r.days}>
                  {r.label}
                </option>
              ))}
            </select>
          </label>
        ))}
      </div>
      <div className="care-save">
        {said && (
          <p role={said.ok ? "status" : "alert"} className={said.ok ? "text-ok" : "text-danger"}>
            {said.text}
          </p>
        )}
        <button type="submit" className="btn btn-primary" disabled={busy}>
          {busy ? "Saving" : "Save"}
        </button>
      </div>
    </form>
  );
}
