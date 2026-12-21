"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import {
  setInspectionItemAction,
  uploadInspectionItemPhotoAction,
  raiseTicketFromInspectionItemAction,
  completeInspectionAction,
  cancelInspectionAction,
} from "@/features/operations/inspection-actions";
import { scoreInspection } from "@/features/operations/inspection-pure";
import type { InspectionDetail, InspectionItemRow } from "@/features/operations/inspection-queries";
import { textareaCls, selectCls } from "@/components/admin/form-shell";

const SEV_LABEL = { minor: "Minor", major: "Major", critical: "Critical" } as const;
const CATEGORIES = ["electrical", "plumbing", "ac", "pool", "internet", "furniture", "appliance", "structural", "landscaping", "pest", "other"];

/** Downscale to <=1600px JPEG so phone photos stay small over mobile data. */
async function shrink(file: File): Promise<File> {
  if (!/^image\/(jpeg|png|webp)$/.test(file.type)) return file;
  try {
    const bmp = await createImageBitmap(file);
    const k = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
    const c = document.createElement("canvas");
    c.width = Math.round(bmp.width * k);
    c.height = Math.round(bmp.height * k);
    c.getContext("2d")!.drawImage(bmp, 0, 0, c.width, c.height);
    const blob: Blob | null = await new Promise((r) => c.toBlob(r, "image/jpeg", 0.8));
    return blob ? new File([blob], "photo.jpg", { type: "image/jpeg" }) : file;
  } catch {
    return file;
  }
}

export function InspectionRunner({ inspection }: { inspection: InspectionDetail }) {
  const router = useRouter();
  const [items, setItems] = useState<InspectionItemRow[]>(inspection.items);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [raising, setRaising] = useState<string | null>(null);
  const [category, setCategory] = useState("other");
  const [notes, setNotes] = useState(inspection.notes ?? "");
  const [, start] = useTransition();
  const readOnly = inspection.status !== "in_progress";
  const score = scoreInspection(items);
  const patch = (id: string, p: Partial<InspectionItemRow>) => setItems((xs) => xs.map((x) => (x.id === id ? { ...x, ...p } : x)));

  const answer = (it: InspectionItemRow, result: "pass" | "fail" | "na") => {
    setMsg(null);
    setBusy(it.id);
    start(async () => {
      const r = await setInspectionItemAction({ itemId: it.id, result, note: it.note });
      if (r.ok) patch(it.id, { result }); else setMsg(r.error);
      setBusy(null);
    });
  };
  const photo = (it: InspectionItemRow, f: File | undefined) => {
    if (!f) return;
    setBusy(it.id);
    start(async () => {
      const small = await shrink(f);
      const fd = new FormData();
      fd.set("itemId", it.id);
      fd.set("file", small);
      const r = await uploadInspectionItemPhotoAction(fd);
      if (r.ok) { patch(it.id, { hasPhoto: true }); if (r.dryRun) setMsg("Photo storage is not configured here: the photo was noted but not saved."); }
      else setMsg(r.error);
      setBusy(null);
    });
  };
  const saveNote = (it: InspectionItemRow) => {
    if (it.result === "pending" || readOnly) return;
    start(async () => { await setInspectionItemAction({ itemId: it.id, result: it.result as "pass" | "fail" | "na", note: it.note }); });
  };
  const raise = (it: InspectionItemRow, kind: "maintenance" | "damage", cause?: "wear" | "guest") => {
    setBusy(it.id);
    start(async () => {
      const r = await raiseTicketFromInspectionItemAction({ itemId: it.id, kind, category: kind === "maintenance" ? (category as never) : undefined, cause });
      if (r.ok) {
        patch(it.id, r.kind === "maintenance" ? { ticketId: r.id } : { damageId: r.id });
        setRaising(null);
        setMsg(r.kind === "maintenance" ? `Maintenance ticket ${r.code ?? ""} created.` : "Damage report created.");
      } else setMsg(r.error);
      setBusy(null);
    });
  };
  const finish = () => {
    setBusy("complete");
    start(async () => {
      const r = await completeInspectionAction({ id: inspection.id, notes });
      if (!r.ok) setMsg(r.error);
      else { setMsg(null); router.refresh(); }
      setBusy(null);
    });
  };

  const areas = Array.from(new Set(items.map((i) => i.area)));
  const big = "min-h-[48px] min-w-[72px] rounded-md border px-4 text-[15px] font-medium disabled:opacity-50";

  return (
    <div className="flex flex-col gap-5">
      <div className="card p-4 flex flex-wrap items-center gap-4">
        <div className="text-[13px] text-ink-2">
          {score.total - score.pending}/{score.total} answered
          {score.scorePct !== null && <> · score <b>{score.scorePct}%</b></>}
          {score.failed > 0 && <> · <span className="text-danger">{score.failed} failed</span></>}
        </div>
        {readOnly && (
          <div className="text-[13px] font-medium" style={{ color: inspection.result === "passed" ? "var(--ok, #15803d)" : "var(--danger, #b91c1c)" }}>
            {inspection.status === "cancelled" ? "Cancelled" : `Completed · ${inspection.result === "passed" ? "Passed" : "Failed"} (${inspection.scorePct}%)`}
          </div>
        )}
      </div>
      {msg && <div role="status" className="card p-3 text-[13px]">{msg}</div>}

      {areas.map((area) => (
        <section key={area} className="flex flex-col gap-3">
          <h2 className="text-[15px] font-semibold text-ink">{area}</h2>
          {items.filter((i) => i.area === area).map((it) => (
            <div key={it.id} className="card p-4 flex flex-col gap-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="text-[15px] text-ink">{it.label}</div>
                <div className="text-[11px] text-ink-3 uppercase tracking-wide">
                  {SEV_LABEL[it.severity]}{it.photoRequired ? " · photo required" : ""}
                </div>
              </div>
              {!readOnly && (
                <div className="flex flex-wrap gap-2">
                  {(["pass", "fail", "na"] as const).map((r) => (
                    <button key={r} type="button" disabled={busy === it.id} onClick={() => answer(it, r)}
                      aria-pressed={it.result === r}
                      className={`${big} ${it.result === r ? (r === "pass" ? "bg-ok/15 border-ok text-ink" : r === "fail" ? "bg-danger/15 border-danger text-ink" : "bg-muted border-line-strong text-ink") : "border-line-soft text-ink-2"}`}>
                      {r === "pass" ? "Pass" : r === "fail" ? "Fail" : "N/A"}
                    </button>
                  ))}
                  <label className={`${big} inline-flex items-center justify-center cursor-pointer border-line-soft text-ink-2`}>
                    {it.hasPhoto ? "Photo added · retake" : "Add photo"}
                    <input type="file" accept="image/*" capture="environment" className="sr-only" onChange={(e) => photo(it, e.target.files?.[0])} />
                  </label>
                </div>
              )}
              {readOnly && <div className="text-[13px] text-ink-2">{it.result === "pass" ? "Pass" : it.result === "fail" ? "Fail" : it.result === "na" ? "N/A" : "Not answered"}{it.hasPhoto ? " · photo" : ""}</div>}
              {(it.result === "fail" || it.note) && (
                <textarea className={textareaCls} rows={2} placeholder="Note (what is wrong?)" value={it.note ?? ""} disabled={readOnly}
                  onChange={(e) => patch(it.id, { note: e.target.value })} onBlur={() => saveNote(it)} />
              )}
              {it.result === "fail" && (
                <div className="flex flex-col gap-2">
                  {it.ticketId && <Link className="text-[13px] underline" href={`/dashboard/operations/maintenance/${it.ticketId}`}>Maintenance ticket raised</Link>}
                  {it.damageId && <Link className="text-[13px] underline" href="/dashboard/operations/damage-reports">Damage report raised</Link>}
                  {!it.ticketId && !it.damageId && inspection.status !== "cancelled" && (
                    raising === it.id ? (
                      <div className="flex flex-wrap items-center gap-2">
                        <select className={selectCls} value={category} onChange={(e) => setCategory(e.target.value)} aria-label="Category">
                          {CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
                        </select>
                        <button type="button" className={`${big} border-line-soft`} disabled={busy === it.id} onClick={() => raise(it, "maintenance")}>Maintenance ticket</button>
                        <button type="button" className={`${big} border-line-soft`} disabled={busy === it.id} onClick={() => raise(it, "damage", "wear")}>Damage (wear, owner)</button>
                        <button type="button" className={`${big} border-line-soft`} disabled={busy === it.id || !inspection.hasSourceBooking} title={inspection.hasSourceBooking ? "" : "No departing booking linked"} onClick={() => raise(it, "damage", "guest")}>Damage (guest)</button>
                      </div>
                    ) : (
                      <button type="button" className={`${big} border-line-soft self-start`} onClick={() => setRaising(it.id)}>Create ticket…</button>
                    )
                  )}
                </div>
              )}
            </div>
          ))}
        </section>
      ))}

      {!readOnly && (
        <div className="card p-4 flex flex-col gap-3">
          <textarea className={textareaCls} rows={2} placeholder="Overall notes (optional)" value={notes} onChange={(e) => setNotes(e.target.value)} />
          <div className="flex flex-wrap gap-3">
            <button type="button" className="btn btn-primary min-h-[48px] px-6" disabled={busy === "complete"} onClick={finish}>
              {busy === "complete" ? "Finishing…" : "Finish inspection"}
            </button>
            <button type="button" className="btn btn-secondary min-h-[48px]" onClick={() => start(async () => { const r = await cancelInspectionAction({ id: inspection.id }); if (r.ok) router.push("/dashboard/operations/inspections"); else setMsg(r.error); })}>
              Cancel inspection
            </button>
          </div>
          <p className="text-[12px] text-ink-3">Finishing a turnover inspection moves the turnover to Done when it passes, or back to In progress for a re-clean when it fails. Photos need a connection; this screen does not queue offline.</p>
        </div>
      )}
    </div>
  );
}
