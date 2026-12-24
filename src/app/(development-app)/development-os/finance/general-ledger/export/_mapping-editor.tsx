"use client";

import { humanize } from "@/lib/display";
import * as React from "react";
import { useRouter } from "next/navigation";
import { inputCls } from "@/components/admin/form-shell";
import { setAccountMapping } from "@/lib/development/accounting-export/gl-export-actions";

interface Row { code: string; name: string; type: string; externalCode: string; externalName: string }

export function MappingEditor({ system, rows }: { system: "xero" | "jurnal"; rows: Row[] }) {
  const router = useRouter();
  const [pending, start] = React.useTransition();
  const [drafts, setDrafts] = React.useState<Record<string, { c: string; n: string }>>({});
  const [msg, setMsg] = React.useState<string | null>(null);
  const val = (r: Row) => drafts[r.code] ?? { c: r.externalCode, n: r.externalName };

  function save(r: Row) {
    const d = val(r);
    setMsg(null);
    start(async () => {
      const res = await setAccountMapping({ system, accountCode: r.code, externalCode: d.c, externalName: d.n });
      setMsg(res.ok ? `Saved ${r.code}.` : res.error);
      if (res.ok) router.refresh();
    });
  }

  return (
    <div className="card overflow-hidden">
      <table className="data">
        <thead>
          <tr><th>Our account</th><th>Type</th><th>{system === "xero" ? "Xero" : "Jurnal"} account code</th><th>External name (optional)</th><th /></tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.code}>
              <td><div className="row-title">{r.name}</div><div className="text-[11px] text-ink-3 font-mono">{r.code}</div></td>
              <td className="text-ink-3">{humanize(r.type)}</td>
              <td><input className={`${inputCls} w-32`} value={val(r).c} onChange={(e) => setDrafts({ ...drafts, [r.code]: { ...val(r), c: e.target.value } })} /></td>
              <td><input className={`${inputCls} w-56`} value={val(r).n} onChange={(e) => setDrafts({ ...drafts, [r.code]: { ...val(r), n: e.target.value } })} /></td>
              <td><button disabled={pending} className="btn btn-secondary btn-sm" onClick={() => save(r)}>Save</button></td>
            </tr>
          ))}
        </tbody>
      </table>
      {msg && <p className="p-3 text-sm text-ink-3">{msg}</p>}
    </div>
  );
}
