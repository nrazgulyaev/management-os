"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Camera } from "lucide-react";
import { StateDot } from "@/components/dashboard/work-page";
import { PassportForm } from "@/components/identity-docs/passport-form";
import { approveGuestIdAction, captureGuestIdAction } from "@/features/checkins/id-capture-actions";
import { completeCheckinAction, completeDeskIdUploadAction, requestDeskIdUploadAction } from "@/features/front-office/checkin-actions";
import { reviewIdentityDocAction, viewIdentityDocAction } from "@/lib/identity-docs/staff-actions";
import { shrinkPhoto } from "@/lib/identity-docs/shrink-photo";

export interface DeskAdult {
  slot: number;
  title: string;
  docId: string | null;
  facts: string;
  /** scanned = read by the camera at the desk, somebody has to compare the name. */
  state: "none" | "sent" | "scanned" | "checked" | "bad";
  problem: string | null;
}

const REASONS = ["The photo is blurry.", "Part of the page is cut off.", "This is not the photo page.", "The document is out of date."];
const STATE = {
  sent: { tone: "warn", words: "Look at it" },
  scanned: { tone: "warn", words: "Compare the name" },
  checked: { tone: "ok", words: "Checked" },
  bad: { tone: "danger", words: "New photo needed" },
} as const;

/** One adult: the photo, what it says, and yes or no. */
export function DeskPassport({ bookingId, adult, locked }: { bookingId: string; adult: DeskAdult; locked: boolean }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [open, setOpen] = useState<"add" | "why" | null>(null);
  const [photo, setPhoto] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const empty = adult.state === "none" || adult.state === "bad";

  const run = (job: () => Promise<{ ok: boolean; error?: string }>) =>
    start(async () => {
      setError(null);
      const r = await job().catch(() => ({ ok: false, error: "It did not work. Try again." }));
      if (!r.ok) return setError(r.error ?? "It did not work. Try again.");
      setOpen(null);
      router.refresh();
    });

  function show() {
    if (!adult.docId) return;
    const id = adult.docId;
    start(async () => {
      setError(null);
      const r = await viewIdentityDocAction(id).catch(() => ({ ok: false as const, error: "Could not open the photo." }));
      if (r.ok) setPhoto(r.url);
      else setError(r.error);
    });
  }

  /** The first adult's passport is read by the system, so nobody types. */
  async function scan(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    const form = new FormData();
    form.set("bookingId", bookingId);
    form.set("docType", "passport");
    form.set("file", await shrinkPhoto(file));
    run(() => captureGuestIdAction(null, form));
  }

  return (
    <li className="ci-adult" data-state={adult.state} data-open={open === "add" ? "" : undefined}>
      {open !== "add" && <div className="pic">
        {photo ? (
          // A signed link that lives for a minute; the PDF case opens in a new tab.
          // eslint-disable-next-line @next/next/no-img-element
          <a href={photo} target="_blank" rel="noopener noreferrer"><img src={photo} alt={`Document of ${adult.title}`} onError={(e) => (e.currentTarget.alt = "Open the file")} /></a>
        ) : adult.docId && !empty ? (
          <button type="button" onClick={show} disabled={pending}>
            {pending ? "Opening…" : "Show the photo"}
          </button>
        ) : adult.state === "none" || adult.state === "bad" ? (
          <span>No photo yet</span>
        ) : (
          <span>Scanned at the desk</span>
        )}
      </div>}
      <div className="who">
        <h3>{adult.title}</h3>
        {adult.facts && <p>{adult.facts}</p>}
        {adult.state !== "none" && <StateDot tone={STATE[adult.state].tone}>{STATE[adult.state].words}</StateDot>}
        {adult.state === "bad" && adult.problem && <p>{adult.problem}</p>}
      </div>

      {!locked && open === null && (
        <div className="acts">
          {adult.state === "sent" && (
            <>
              <button type="button" className="btn btn-primary" disabled={pending} onClick={() => run(() => reviewIdentityDocAction(adult.docId!, "verify"))}>
                It is right
              </button>
              <button type="button" className="btn btn-secondary" disabled={pending} onClick={() => setOpen("why")}>
                Ask for a new one
              </button>
            </>
          )}
          {adult.state === "scanned" && (
            <button type="button" className="btn btn-primary" disabled={pending} onClick={() => run(() => approveGuestIdAction(bookingId))}>
              The name is right
            </button>
          )}
          {empty &&
            (adult.slot === 0 ? (
              <label className="btn btn-primary" aria-disabled={pending}>
                <Camera size={18} aria-hidden /> {pending ? "Reading…" : "Photograph the passport"}
                <input type="file" accept="image/*" capture="environment" onChange={scan} disabled={pending} />
              </label>
            ) : (
              <button type="button" className="btn btn-primary" onClick={() => setOpen("add")}>
                <Camera size={18} aria-hidden /> Add the passport
              </button>
            ))}
        </div>
      )}
      {open === "why" && (
        <div className="why" role="group" aria-label="What is wrong with the photo?">
          <p>What is wrong? The guest will read it.</p>
          {REASONS.map((r) => (
            <button key={r} type="button" disabled={pending} onClick={() => run(() => reviewIdentityDocAction(adult.docId!, "reject", r))}>
              {r}
            </button>
          ))}
          <button type="button" className="no" onClick={() => setOpen(null)}>
            Cancel
          </button>
        </div>
      )}
      {open === "add" && (
        <PassportForm
          slot={adult.slot}
          submitLabel="Save"
          upload={{
            request: (a) => requestDeskIdUploadAction({ bookingId, slot: adult.slot, ...a }),
            complete: (a) => completeDeskIdUploadAction({ bookingId, slot: adult.slot, ...a }),
          }}
          onDone={() => {
            setOpen(null);
            router.refresh();
          }}
        >
          <button type="button" className="btn btn-ghost" onClick={() => setOpen(null)}>
            Cancel
          </button>
        </PassportForm>
      )}
      {error && (
        <p className="ci-error" role="alert">
          {error}
        </p>
      )}
    </li>
  );
}

/** The one button at the end: the booking becomes checked in and the code appears. */
export function HandOverKey({ bookingId, blocked, missing, here, approved }: { bookingId: string; blocked: boolean; missing: number; here: boolean; approved: boolean }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [without, setWithout] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function finish() {
    setError(null);
    start(async () => {
      const r = await completeCheckinAction({ bookingId, withoutIds: without }).catch(() => ({ ok: false as const, error: "It did not work. Try again." }));
      if (!r.ok) return setError(r.error);
      router.refresh();
    });
  }

  if (blocked) {
    return (
      <>
        <h2>Please wait with the key</h2>
        <p>{approved ? "The check-in is approved. The guest sees the door code as soon as the villa is ready." : "Add the passports now. The key can be handed over as soon as the villa is ready."}</p>
        <Link href="/dashboard/front-office/readiness" className="btn">
          See villa readiness
        </Link>
      </>
    );
  }
  return (
    <>
      <h2>{here ? "No door code yet" : "Hand over the key"}</h2>
      <p>{here ? "The guest is marked as checked in, but has no code." : "The booking becomes checked in, and you see the door code to give to the guest."}</p>
      {missing > 0 && (
        <label className="skip">
          <input type="checkbox" checked={without} onChange={(e) => setWithout(e.target.checked)} />
          <span>Check in without {missing === 1 ? "the missing passport" : `the ${missing} missing passports`}</span>
        </label>
      )}
      <button type="button" className="btn" onClick={finish} disabled={pending || (missing > 0 && !without)}>
        {pending ? "One moment…" : here ? "Give the door code" : "Check in and show the code"}
      </button>
      {error && (
        <p className="ci-error" role="alert">
          {error}
        </p>
      )}
    </>
  );
}
