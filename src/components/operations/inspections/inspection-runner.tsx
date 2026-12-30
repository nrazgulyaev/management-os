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
import { FigureStrip } from "@/components/dashboard/work-page";
import { humanize } from "@/lib/display";

const SEV_LABEL = { minor: "Small fault", major: "Serious fault", critical: "Guest cannot move in" } as const;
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
    if (!q.online) { setMsg("You need a connection for this."); return; }
    setBusy(it.id);
    start(async () => {
      const r = await raiseTicketFromInspectionItemAction({ itemId: it.id, kind, category: kind === "maintenance" ? (category as never) : undefined, cause });
      if (r.ok) {
        patch(it.id, r.kind === "maintenance" ? { ticketId: r.id } : { damageId: r.id });
        setRaising(null);
        setMsg(r.kind === "maintenance" ? `Repair ${r.code ?? ""} is made.` : "The damage is written down.");
      } else setMsg(r.error);
      setBusy(null);
    });
  };
  const finish = () => {
    // Queuing a finish locks the form, so refuse here what the server would
    // refuse later, while the missing answers and photos can still be added.
    const blockers = completionBlockers(items);
    if (blockers.length) { setMsg(blockers.join(" ")); return; }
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

  return (
    <div className="check-run">
      <FigureStrip
        lead={
          readOnly
            ? { label: "Result", value: inspection.status === "cancelled" ? "Cancelled" : inspection.result === "passed" ? "Passed" : "Not passed", sub: inspection.scorePct === null ? undefined : `${inspection.scorePct}% is right` }
            : { label: "Answered", value: `${score.total - score.pending} of ${score.total}`, share: score.total ? (score.total - score.pending) / score.total : 0 }
        }
        rest={[
          { label: "Right", value: score.total - score.pending - score.failed, sub: "points" },
          { label: "Wrong", value: score.failed, sub: "make a repair from each", tone: score.failed > 0 ? "danger" : undefined },
        ]}
      />
      <FieldQueueBanner q={q} noun="inspection" />
      {msg && <div role="status" className="sheet-note">{msg}</div>}

      {areas.map((area) => (
        <section key={area} className="area">
          <h2>{area}</h2>
          {items.filter((i) => i.area === area).map((it) => (
            <div key={it.id} className="card point" data-result={it.result}>
              <div className="what">
                <b>{it.label}</b>
                <small>
                  {SEV_LABEL[it.severity]}{it.photoRequired ? ", photo needed" : ""}
                  {q.summary.pendingItemIds.has(it.id) ? ", saved on this device" : ""}
                </small>
              </div>
              {!readOnly && (
                <div className="picks">
                  {(["pass", "fail", "na"] as const).map((r) => (
                    <button key={r} type="button" disabled={locked} onClick={() => answer(it, r)}
                      aria-pressed={it.result === r} data-pick={r}>
                      {r === "pass" ? "Pass" : r === "fail" ? "Fail" : "N/A"}
                    </button>
                  ))}
                  <label data-has={it.hasPhoto || undefined}>
                    {it.hasPhoto ? "Photo added, retake" : "Add photo"}
                    <input type="file" accept="image/*" capture="environment" className="sr-only" disabled={locked || busy === it.id} onChange={(e) => photo(it, e.target.files?.[0])} />
                  </label>
                </div>
              )}
              {readOnly && <div className="verdict">{it.result === "pass" ? "Pass" : it.result === "fail" ? "Fail" : it.result === "na" ? "N/A" : "Not answered"}{it.hasPhoto ? ", with a photo" : ""}</div>}
              {(it.result === "fail" || it.note) && (
                <textarea rows={2} placeholder="Note (what is wrong?)" value={it.note ?? ""} disabled={locked}
                  onChange={(e) => { typing.current.add(it.id); patch(it.id, { note: e.target.value }); }} onBlur={() => saveNote(it)} />
              )}
              {it.result === "fail" && (
                <div className="next">
                  {it.ticketId && <Link href={`/dashboard/operations/maintenance/${it.ticketId}`}>Open the repair</Link>}
                  {it.damageId && <Link href="/dashboard/operations/damage-reports">Open the damage</Link>}
                  {!it.ticketId && !it.damageId && inspection.status !== "cancelled" && !q.summary.pendingItemIds.has(it.id) && (
                    raising === it.id ? (
                      <div className="row-acts">
                        <select value={category} onChange={(e) => setCategory(e.target.value)} aria-label="Category">
                          {CATEGORIES.map((c) => <option key={c} value={c}>{humanize(c)}</option>)}
                        </select>
                        <button type="button" className="btn btn-secondary" disabled={busy === it.id} onClick={() => raise(it, "maintenance")}>Make a repair</button>
                        <button type="button" className="btn btn-secondary" disabled={busy === it.id} onClick={() => raise(it, "damage", "wear")}>Worn out, owner pays</button>
                        <button type="button" className="btn btn-secondary" disabled={busy === it.id || !inspection.hasSourceBooking} title={inspection.hasSourceBooking ? "" : "No guest is linked to this check"} onClick={() => raise(it, "damage", "guest")}>Guest broke it</button>
                      </div>
                    ) : (
                      <button type="button" className="btn btn-secondary" onClick={() => setRaising(it.id)}>What to do with it</button>
                    )
                  )}
                </div>
              )}
            </div>
          ))}
        </section>
      ))}

      {!readOnly && (
        <div className="card end">
          <textarea rows={2} placeholder="Anything else about the villa" value={notes} onChange={(e) => setNotes(e.target.value)} />
          <div className="row-acts">
            <button type="button" className="btn btn-primary" disabled={busy === "complete" || q.summary.completionQueued} onClick={finish}>
              {busy === "complete" ? "Finishing…" : q.summary.completionQueued ? "Finish queued" : "Finish inspection"}
            </button>
            <button type="button" className="btn btn-ghost" disabled={q.summary.completionQueued} onClick={() => start(async () => { if (!q.online) { setMsg("Cancelling needs a connection."); return; } const r = await cancelInspectionAction({ id: inspection.id }); if (r.ok) router.push("/dashboard/operations/inspections"); else setMsg(r.error); })}>
              Cancel inspection
            </button>
          </div>
          <p>If the villa passes, the cleaning is closed. If not, it goes back to the cleaner. Without a connection the answers and photos stay on this phone and are sent later.</p>
        </div>
      )}
    </div>
  );
}
