"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import {
  raiseTicketFromInspectionItemAction,
  cancelInspectionAction,
} from "@/features/operations/inspection-actions";
import { FieldQueueBanner, useFieldGroup, wakeSync } from "@/components/field/field-queue-status";
import { enqueueFieldOp, getFieldQueueSnapshot, queueOfflinePhoto } from "@/lib/development/client/offline-queue";
import { overlayInspectionItems } from "@/lib/development/client/field-op-pure";
import { completionBlockers, scoreInspection } from "@/features/operations/inspection-pure";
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

/**
 * Offline-first: every answer, note, photo and the final "Finish" go into the
 * on-device queue first (stable client ids), then drain in order when online.
 * The server dedupes by op id; completion only runs after its items and photos
 * have synced. Raising tickets and cancelling stay online-only.
 */
export function InspectionRunner({ inspection, viewerId }: { inspection: InspectionDetail; viewerId: string }) {
  const router = useRouter();
  const [items, setItems] = useState<InspectionItemRow[]>(inspection.items);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [raising, setRaising] = useState<string | null>(null);
  const [category, setCategory] = useState("other");
  const [notes, setNotes] = useState(inspection.notes ?? "");
  const [, start] = useTransition();
  const q = useFieldGroup(inspection.id, viewerId, inspection.status === "in_progress");
  const readOnly = inspection.status !== "in_progress";
  const locked = readOnly || q.summary.completionQueued;
  const score = scoreInspection(items);
  // Items whose note is being typed and is not queued yet.
  const typing = useRef(new Set<string>());
  const patch = (id: string, p: Partial<InspectionItemRow>) => setItems((xs) => xs.map((x) => (x.id === id ? { ...x, ...p } : x)));

  // Unsynced local answers/photos win over the (possibly stale) server render.
  useEffect(() => {
    // The queue is re-read at any time: it must not wipe a note still being typed.
    setItems((xs) =>
      overlayInspectionItems(xs, q.ops, q.photos, inspection.id, viewerId).map((it, i) =>
        typing.current.has(it.id) ? { ...it, note: xs[i].note } : it,
      ),
    );
  }, [q.ops, q.photos, inspection.id, viewerId]);
  // Completion finished syncing while this page is open: pull the final state.
  const hadCompletion = useRef(false);
  useEffect(() => {
    if (hadCompletion.current && !q.summary.completionQueued && q.summary.failed === 0) router.refresh();
    hadCompletion.current = q.summary.completionQueued;
  }, [q.summary.completionQueued, q.summary.failed, router]);

  const queueItem = async (it: InspectionItemRow, result: "pass" | "fail" | "na", note: string | null) => {
    await enqueueFieldOp({
      kind: "inspection.item", group: inspection.id, owner: viewerId, coalesceKey: `item:${it.id}`,
      payload: { itemId: it.id, result, note },
    });
    wakeSync();
    void q.kick();
  };
  const answer = (it: InspectionItemRow, result: "pass" | "fail" | "na") => {
    setMsg(null);
    patch(it.id, { result });
    void queueItem(it, result, it.note);
  };
  const photo = (it: InspectionItemRow, f: File | undefined) => {
    if (!f) return;
    setBusy(it.id);
    start(async () => {
      const small = await shrink(f);
      try {
        await queueOfflinePhoto({
          blob: small,
          metadata: { target: "inspection_item", targetId: it.id, group: inspection.id, owner: viewerId, fileName: "photo.jpg" },
        });
      } catch {
        setMsg("The photo could not be saved on this device. Free some space and take it again.");
        setBusy(null);
        return;
      }
      patch(it.id, { hasPhoto: true });
      wakeSync();
      setBusy(null);
      void q.kick();
    });
  };
  const saveNote = (it: InspectionItemRow) => {
    if (it.result === "pending" || locked) return;
    void queueItem(it, it.result as "pass" | "fail" | "na", it.note).then(() => typing.current.delete(it.id));
  };
  const raise = (it: InspectionItemRow, kind: "maintenance" | "damage", cause?: "wear" | "guest") => {
    if (!q.online) { setMsg("Raising a ticket needs a connection."); return; }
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
    // Queuing a finish locks the form, so refuse here what the server would
    // refuse later, while the missing answers and photos can still be added.
    const blockers = completionBlockers(items);
    if (blockers.length) { setMsg(blockers.join(" · ")); return; }
    setBusy("complete");
    start(async () => {
      await enqueueFieldOp({
        kind: "inspection.complete", group: inspection.id, owner: viewerId, waitAll: true, coalesceKey: `complete:${inspection.id}`,
        payload: { id: inspection.id, notes },
      });
      wakeSync();
      if (q.online) {
        await q.kick();
        const snap = await getFieldQueueSnapshot();
        const stillQueued = snap.ops.some((o) => o.group === inspection.id && o.kind === "inspection.complete");
        if (!stillQueued) { setMsg(null); router.refresh(); }
        else setMsg("Finish is saved on this device. It will complete once every answer and photo has synced.");
      } else {
        setMsg("You are offline. Finish is saved on this device and will run after every answer and photo has synced.");
      }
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
      <FieldQueueBanner q={q} noun="inspection" />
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
                  {q.summary.pendingItemIds.has(it.id) ? " · saved on this device" : ""}
                </div>
              </div>
              {!readOnly && (
                <div className="flex flex-wrap gap-2">
                  {(["pass", "fail", "na"] as const).map((r) => (
                    <button key={r} type="button" disabled={locked} onClick={() => answer(it, r)}
                      aria-pressed={it.result === r}
                      className={`${big} ${it.result === r ? (r === "pass" ? "bg-ok/15 border-ok text-ink" : r === "fail" ? "bg-danger/15 border-danger text-ink" : "bg-muted border-line-strong text-ink") : "border-line-soft text-ink-2"}`}>
                      {r === "pass" ? "Pass" : r === "fail" ? "Fail" : "N/A"}
                    </button>
                  ))}
                  <label className={`${big} inline-flex items-center justify-center cursor-pointer border-line-soft text-ink-2`}>
                    {it.hasPhoto ? "Photo added · retake" : "Add photo"}
                    <input type="file" accept="image/*" capture="environment" className="sr-only" disabled={locked || busy === it.id} onChange={(e) => photo(it, e.target.files?.[0])} />
                  </label>
                </div>
              )}
              {readOnly && <div className="text-[13px] text-ink-2">{it.result === "pass" ? "Pass" : it.result === "fail" ? "Fail" : it.result === "na" ? "N/A" : "Not answered"}{it.hasPhoto ? " · photo" : ""}</div>}
              {(it.result === "fail" || it.note) && (
                <textarea className={textareaCls} rows={2} placeholder="Note (what is wrong?)" value={it.note ?? ""} disabled={locked}
                  onChange={(e) => { typing.current.add(it.id); patch(it.id, { note: e.target.value }); }} onBlur={() => saveNote(it)} />
              )}
              {it.result === "fail" && (
                <div className="flex flex-col gap-2">
                  {it.ticketId && <Link className="text-[13px] underline" href={`/dashboard/operations/maintenance/${it.ticketId}`}>Maintenance ticket raised</Link>}
                  {it.damageId && <Link className="text-[13px] underline" href="/dashboard/operations/damage-reports">Damage report raised</Link>}
                  {!it.ticketId && !it.damageId && inspection.status !== "cancelled" && !q.summary.pendingItemIds.has(it.id) && (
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
            <button type="button" className="btn btn-primary min-h-[48px] px-6" disabled={busy === "complete" || q.summary.completionQueued} onClick={finish}>
              {busy === "complete" ? "Finishing…" : q.summary.completionQueued ? "Finish queued" : "Finish inspection"}
            </button>
            <button type="button" className="btn btn-secondary min-h-[48px]" disabled={q.summary.completionQueued} onClick={() => start(async () => { if (!q.online) { setMsg("Cancelling needs a connection."); return; } const r = await cancelInspectionAction({ id: inspection.id }); if (r.ok) router.push("/dashboard/operations/inspections"); else setMsg(r.error); })}>
              Cancel inspection
            </button>
          </div>
          <p className="text-[12px] text-ink-3">Finishing a turnover inspection moves the turnover to Done when it passes, or back to In progress for a re-clean when it fails. Answers, notes, photos and Finish work offline: they are saved on this device and sent in order when you reconnect (raising tickets and cancelling need a connection).</p>
        </div>
      )}
    </div>
  );
}
