"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Camera, Check, TriangleAlert } from "lucide-react";
import { cleanerStepAction, reportCleaningProblemAction } from "@/features/operations/cleaning-actions";
import { completeChecklistAction, updateChecklistItemAction, updateOperationTaskStatusAction } from "@/features/operations/actions";
import { fieldPhrase, fieldWords, ITEM_PROBLEMS, TASK_PROBLEMS, type FieldLang } from "@/features/field/i18n";
import { NoteBox, type SentNote } from "@/components/field/note-box";
import { shrinkPhoto } from "@/components/field/shrink-photo";
import { drainPendingPhotos, queueOfflinePhoto } from "@/lib/development/client/offline-queue";

export interface CleanerItem {
  id: string;
  section: string;
  label: string;
  status: string;
  required: boolean;
  photo: boolean;
  notes: string | null;
  /** Photos already on the server. */
  photos: string[];
  /** What the AI asks to look at again on the last photo. Advice only: the line stays done. */
  advice: string | null;
}

const form = (o: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(o)) f.set(k, v);
  return f;
};

/** One cleaning on the phone: start, tick the lines, take the photos, finish. */
export function CleanerTask({
  lang,
  taskId,
  viewerId,
  status,
  checklistId,
  items,
  step,
  notes,
}: {
  lang: FieldLang;
  taskId: string;
  viewerId?: string;
  status: string;
  checklistId: string | null;
  items: CleanerItem[];
  /** How far this cleaner is before the start. */
  step: "new" | "accepted" | "on_way";
  notes: SentNote[];
}) {
  const t = fieldWords(lang);
  const router = useRouter();
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [asking, setAsking] = React.useState<CleanerItem | "task" | null>(null);
  // What was tapped here, until the server's answer is on the page.
  const [tapped, setTapped] = React.useState<Record<string, string>>({});
  const [taken, setTaken] = React.useState<Record<string, string[]>>({});

  const stateOf = (i: CleanerItem) => tapped[i.id] ?? i.status;
  const photosOf = (i: CleanerItem) => [...i.photos, ...(taken[i.id] ?? [])];

  async function attempt(fn: () => Promise<{ ok: boolean }>, message: string = t.failed): Promise<boolean> {
    setError(null);
    try {
      if ((await fn()).ok) return true;
    } catch {
      /* no signal */
    }
    setError(message);
    return false;
  }

  async function move(to: string) {
    setBusy(true);
    if (await attempt(() => updateOperationTaskStatusAction(null, form({ id: taskId, status: to })))) router.refresh();
    setBusy(false);
  }

  async function tell(next: "accepted" | "on_way") {
    setBusy(true);
    if (await attempt(() => cleanerStepAction({ taskId, step: next }))) router.refresh();
    setBusy(false);
  }

  async function mark(i: CleanerItem, to: "done" | "pending") {
    const before = stateOf(i);
    setTapped((s) => ({ ...s, [i.id]: to }));
    if (!(await attempt(() => updateChecklistItemAction(null, form({ itemId: i.id, status: to }))))) setTapped((s) => ({ ...s, [i.id]: before }));
  }

  async function photo(i: CleanerItem, file: File) {
    const blob = await shrinkPhoto(file);
    setTaken((s) => ({ ...s, [i.id]: [...(s[i.id] ?? []), URL.createObjectURL(blob)] }));
    try {
      // Kept on the phone first, so a photo taken without a signal is not lost.
      await queueOfflinePhoto({ blob, metadata: { taskId, target: "checklist_item", targetId: i.id, owner: viewerId, fileName: "photo.jpg" } });
      void drainPendingPhotos();
    } catch {
      setError(t.failed);
      return;
    }
    if (stateOf(i) !== "done") await mark(i, "done");
  }

  /** Work without a checklist: photos belong to the task itself. */
  async function taskPhoto(file: File) {
    try {
      const blob = await shrinkPhoto(file);
      await queueOfflinePhoto({ blob, metadata: { taskId, target: "task", targetId: taskId, owner: viewerId, fileName: "photo.jpg" } });
      setTaken((s) => ({ ...s, [taskId]: [...(s[taskId] ?? []), URL.createObjectURL(blob)] }));
      void drainPendingPhotos();
    } catch {
      setError(t.failed);
    }
  }

  async function finish() {
    setBusy(true);
    if (!checklistId) {
      await move("needs_review");
      return;
    }
    await drainPendingPhotos({ ignoreBackoff: true }).catch(() => undefined);
    const waiting = items.some((i) => (taken[i.id] ?? []).length > 0);
    if (await attempt(() => completeChecklistAction(null, form({ checklistId })), waiting ? t.photosWaiting : t.failed)) router.refresh();
    setBusy(false);
  }

  const bad = error && (
    <p className="fl-error" role="alert">
      {error}
    </p>
  );
  const problem = asking && (
    <ProblemForm
      lang={lang}
      reasons={asking === "task" ? TASK_PROBLEMS : ITEM_PROBLEMS}
      title={asking === "task" ? t.why : t.whatProblem}
      onClose={() => setAsking(null)}
      onSend={async (reason, text) => {
        const item = asking === "task" ? null : asking;
        const ok = await attempt(() => reportCleaningProblemAction({ taskId, itemId: item?.id, reason, text }));
        if (!ok) return;
        if (item) setTapped((s) => ({ ...s, [item.id]: "failed" }));
        setAsking(null);
        router.refresh();
      }}
    />
  );

  if (["needs_review", "completed", "approved"].includes(status)) {
    return (
      <div className="fl-thanks">
        <Check aria-hidden />
        <h2>{t.thanks}</h2>
        <p>{status === "needs_review" ? t.waitCheck : t.checked}</p>
        <a href="/field">{t.backToday}</a>
      </div>
    );
  }

  if (status !== "in_progress") {
    return (
      <div className="fl-go">
        {status === "blocked" && <p className="fl-warn">{t.stopped}</p>}
        {status !== "blocked" && step === "new" ? (
          <button type="button" className="fl-big" disabled={busy} onClick={() => tell("accepted")}>
            {t.accept}
          </button>
        ) : status !== "blocked" && step === "accepted" ? (
          <>
            <button type="button" className="fl-big" disabled={busy} onClick={() => tell("on_way")}>
              {t.setOff}
            </button>
            <button type="button" className="fl-second" disabled={busy} onClick={() => move("in_progress")}>
              {t.atVilla}
            </button>
          </>
        ) : (
          <button type="button" className="fl-big" disabled={busy} onClick={() => move("in_progress")}>
            {status === "blocked" ? t.again : t.start}
          </button>
        )}
        {status !== "blocked" && (
          <button type="button" className="fl-quiet" onClick={() => setAsking("task")}>
            {t.cannotWork}
          </button>
        )}
        {bad}
        {problem}
        {status === "blocked" && <NoteBox lang={lang} taskId={taskId} sent={notes} />}
      </div>
    );
  }

  const settled = (i: CleanerItem) => stateOf(i) !== "pending" && !(i.photo && stateOf(i) === "done" && photosOf(i).length === 0);
  const left = items.filter((i) => i.required && !settled(i)).length;
  const sections = [...new Set(items.map((i) => i.section))];

  return (
    <div className="fl-work">
      {items.length > 0 && (
        <div className="fl-progress" aria-label={`${items.filter(settled).length} / ${items.length}`}>
          <span>{t.tapWhenDone}</span>
          <b>
            {items.filter(settled).length}
            <small>/{items.length}</small>
          </b>
          <i aria-hidden>
            <u style={{ width: `${(items.filter(settled).length / items.length) * 100}%` }} />
          </i>
        </div>
      )}
      {items.length === 0 && (
        <ul>
          <li data-state={taken[taskId] ? "done" : undefined}>
            <label className="line">
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp"
                capture="environment"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  e.target.value = "";
                  if (f) void taskPhoto(f);
                }}
              />
              <span className="mark">
                <Camera aria-hidden />
              </span>
              <span className="txt">{taken[taskId] ? t.morePhoto : t.takePhoto}</span>
            </label>
            {taken[taskId] && (
              <div className="shots">
                {taken[taskId].map((u) => (
                  <span key={u} style={{ backgroundImage: `url(${JSON.stringify(u)})` }} role="img" aria-label={t.takePhoto} />
                ))}
              </div>
            )}
          </li>
        </ul>
      )}
      {sections.map((s) => (
        <section key={s}>
          <h2>{fieldPhrase(lang, s)}</h2>
          <ul>
            {items
              .filter((i) => i.section === s)
              .map((i) => {
                const state = stateOf(i);
                const shots = photosOf(i);
                const done = state === "done" && settled(i);
                return (
                  <li key={i.id} data-state={state === "failed" ? "failed" : done ? "done" : undefined}>
                    {i.photo ? (
                      <label className="line">
                        <input
                          type="file"
                          accept="image/jpeg,image/png,image/webp"
                          capture="environment"
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            e.target.value = "";
                            if (f) void photo(i, f);
                          }}
                        />
                        <span className="mark">{done ? <Check aria-hidden /> : <Camera aria-hidden />}</span>
                        <span className="txt">
                          {fieldPhrase(lang, i.label)}
                          <em>{shots.length > 0 ? t.morePhoto : t.takePhoto}</em>
                        </span>
                      </label>
                    ) : (
                      <button type="button" className="line" aria-pressed={done} onClick={() => mark(i, done ? "pending" : "done")}>
                        <span className="mark">{state === "failed" ? <TriangleAlert aria-hidden /> : <Check aria-hidden />}</span>
                        <span className="txt">{fieldPhrase(lang, i.label)}</span>
                      </button>
                    )}
                    {shots.length > 0 && (
                      <div className="shots">
                        {shots.map((u) => (
                          <span key={u} style={{ backgroundImage: `url(${JSON.stringify(u)})` }} role="img" aria-label={fieldPhrase(lang, i.label)} />
                        ))}
                      </div>
                    )}
                    {i.advice && !taken[i.id] && state !== "failed" && (
                      <p className="look">
                        <b>{t.lookAgain}</b>
                        {i.advice}
                      </p>
                    )}
                    {state === "failed" ? (
                      <p className="sent">{t.problemSent}</p>
                    ) : (
                      !done && (
                        <button type="button" className="oops" onClick={() => setAsking(i)}>
                          {t.problem}
                        </button>
                      )
                    )}
                  </li>
                );
              })}
          </ul>
        </section>
      ))}
      <NoteBox lang={lang} taskId={taskId} sent={notes} />
      <button type="button" className="fl-quiet" onClick={() => setAsking("task")}>
        {t.cannotWork}
      </button>
      {bad}
      <div className="fl-finish">
        <button type="button" className="fl-big" disabled={busy || left > 0} onClick={finish}>
          {busy ? t.sending : left > 0 ? `${left} ${t.leftToDo}` : t.finish}
        </button>
      </div>
      {problem}
    </div>
  );
}

/** A reason in one tap; typing is optional. */
function ProblemForm({
  lang,
  title,
  reasons,
  onClose,
  onSend,
}: {
  lang: FieldLang;
  title: string;
  reasons: Record<string, string>;
  onClose: () => void;
  onSend: (reason: string, text: string) => Promise<void>;
}) {
  const t = fieldWords(lang);
  const ref = React.useRef<HTMLDialogElement>(null);
  const [reason, setReason] = React.useState<string | null>(null);
  const [text, setText] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  React.useEffect(() => {
    ref.current?.showModal();
  }, []);
  return (
    <dialog ref={ref} className="fl-ask" aria-label={title} onClose={onClose}>
      <h2>{title}</h2>
      <div className="why">
        {Object.entries(reasons).map(([en, id]) => (
          <button key={en} type="button" aria-pressed={reason === en} onClick={() => setReason(en)}>
            {lang === "id" ? id : en}
          </button>
        ))}
      </div>
      <textarea rows={2} maxLength={500} value={text} onChange={(e) => setText(e.target.value)} placeholder={t.writeMore} aria-label={t.writeMore} />
      <button
        type="button"
        className="fl-big"
        disabled={busy || (!reason && !text.trim())}
        onClick={async () => {
          setBusy(true);
          await onSend(reason ?? "", text.trim());
          setBusy(false);
        }}
      >
        {busy ? t.sending : t.send}
      </button>
      <button type="button" className="fl-quiet" onClick={onClose}>
        {t.cancel}
      </button>
    </dialog>
  );
}
