"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, Check, Minus, Plus } from "lucide-react";
import { PassportForm, type PassportUpload } from "@/components/identity-docs/passport-form";
import { completeGuestIdentityUploadAction, requestGuestIdentityUploadAction } from "@/features/checkins/guest-identity-actions";
import { confirmStayArrivalAction, submitStayCheckinAction } from "@/features/checkins/guest-actions";
import type { KeyState } from "@/features/checkins/key-gate";
import { StaySteps } from "@/components/front-office/stay-parts";
import { nightsBetween, stayDay } from "@/lib/stay-dates";

export interface AdultDoc {
  slot: number;
  /** On file and good: sent or checked. */
  ok: boolean;
  checked: boolean;
  /** What is wrong with the one that was sent. */
  problem: string | null;
}

export interface OnlineCheckInProps {
  /** Null = the sample stay: nothing is sent. */
  token: string | null;
  backHref: string;
  villaName: string;
  photoUrl: string | null;
  checkIn: string;
  checkOut: string;
  /** Today in Bali, YYYY-MM-DD. */
  today: string;
  /** "HH:MM" the villa is ready from. */
  readyFrom: string;
  adults: number;
  /** Everyone in the booking, children included. */
  guests: number;
  docs: AdultDoc[];
  /** The team already scanned the first adult's passport. */
  scannedAtDesk: boolean;
  uploads: boolean;
  /** "HH:MM" when the guest already told us. */
  arrival: string | null;
  sent: boolean;
  here: boolean;
  keyState: KeyState;
  phone: string | null;
  /** The button that shows the code; the page passes it only when the code may be seen. */
  doorCode?: React.ReactNode;
  /** Arrival instructions. */
  children?: React.ReactNode;
}

const CLOCKS = ["14:00", "16:00", "18:00", "20:00", "22:00"];

/** Check-in from the guest's phone: one passport per screen, the arrival time, then the key. */
export function OnlineCheckIn(props: OnlineCheckInProps) {
  const { token, adults, uploads } = props;
  const router = useRouter();
  const [docs, setDocs] = React.useState(props.docs);
  const [skipped, setSkipped] = React.useState<number[]>([]);
  const [country, setCountry] = React.useState("");
  const [arrival, setArrival] = React.useState(props.arrival);
  const [guests, setGuests] = React.useState(props.guests);
  const [sent, setSent] = React.useState(props.sent);
  const [here, setHere] = React.useState(props.here);
  React.useEffect(() => setDocs(props.docs), [props.docs]);

  const has = (slot: number) => docs.some((d) => d.slot === slot && d.ok) || (slot === 0 && props.scannedAtDesk);
  const slots = Array.from({ length: adults }, (_, i) => i);
  const nextMissing = (skip: number[]) => (uploads ? slots.find((i) => !has(i) && !skip.includes(i)) : undefined);
  /** A passport slot, the arrival question, or the result. */
  const [view, setView] = React.useState<number | "arrival" | "done">(() => (props.sent ? "done" : (nextMissing([]) ?? "arrival")));
  const top = React.useRef<HTMLDivElement>(null);

  function go(to: number | "arrival" | "done") {
    setView(to);
    requestAnimationFrame(() => {
      window.scrollTo({ top: 0 });
      top.current?.focus({ preventScroll: true });
    });
  }

  function afterPassport(slot: number, from: "sent" | "skipped") {
    const skip = from === "skipped" ? [...skipped, slot] : skipped;
    setSkipped(skip);
    if (from === "sent") setDocs((d) => [...d.filter((x) => x.slot !== slot), { slot, ok: true, checked: false, problem: null }]);
    const next = uploads ? slots.find((i) => i !== slot && !has(i) && !skip.includes(i)) : undefined;
    go(next ?? (sent ? "done" : "arrival"));
    if (token) router.refresh();
  }

  if (view === "done") {
    return (
      <div ref={top} tabIndex={-1} className="ci">
        <Result
          {...props}
          here={here}
          onHere={() => setHere(true)}
          arrival={arrival}
          missing={uploads ? slots.filter((i) => !has(i)) : []}
          problems={docs.filter((d) => d.problem !== null)}
          onPassport={(slot) => {
            setSkipped([]);
            go(slot);
          }}
          onArrival={() => go("arrival")}
        />
      </div>
    );
  }

  const steps: (number | "arrival")[] = uploads ? [...slots, "arrival"] : ["arrival"];
  const at = steps.indexOf(view);
  const problem = typeof view === "number" ? docs.find((d) => d.slot === view)?.problem : null;
  return (
    <div ref={top} tabIndex={-1} className="ci">
      <header className="ci-top" style={props.photoUrl ? { backgroundImage: `url(${JSON.stringify(props.photoUrl)})` } : undefined}>
        <Link href={props.backHref} className="back" aria-label="Back to your stay">
          <ArrowLeft size={20} aria-hidden />
        </Link>
        <div>
          <p>
            {props.villaName}, {stayDay(props.checkIn)} to {stayDay(props.checkOut)}
          </p>
          <h1>Online check-in</h1>
          {!sent && steps.length > 1 && (
            <div className="bar" role="img" aria-label={`Step ${at + 1} of ${steps.length}`}>
              {steps.map((s, i) => (
                <i key={s} data-on={i <= at ? "" : undefined} />
              ))}
            </div>
          )}
        </div>
      </header>

      {typeof view === "number" ? (
        <section className="ci-card" key={view}>
          <h2>{adults === 1 ? "Your passport" : view === 0 ? "Passport of the first adult" : view === 1 ? "Passport of the second adult" : `Passport of adult ${view + 1}`}</h2>
          <p className="lead">
            Photograph the page with your picture. The villa needs it to register {adults === 1 ? "you" : "every adult"}. Only the villa team sees it, and it is deleted after your stay.
          </p>
          {problem && (
            <p className="ci-error" role="alert">
              We need a new photo: {problem}
            </p>
          )}
          <PassportForm
            slot={view}
            country={country}
            submitLabel="Save and continue"
            upload={token ? guestUpload(token, view) : null}
            onDone={(c) => {
              setCountry(c);
              afterPassport(view, "sent");
            }}
          >
            <button type="button" className="btn btn-ghost" onClick={() => (sent ? go("done") : afterPassport(view, "skipped"))}>
              {sent ? "Back" : "I will show it on arrival"}
            </button>
          </PassportForm>
        </section>
      ) : (
        <Arrival
          {...props}
          arrival={arrival}
          guests={guests}
          sent={sent}
          onBack={sent ? () => go("done") : at > 0 ? () => go(at - 1) : null}
          onSaved={(time, count) => {
            if (time) setArrival(time);
            setGuests(count);
            setSent(true);
            go("done");
            if (token) router.refresh();
          }}
        />
      )}
    </div>
  );
}

const guestUpload = (token: string, slot: number): PassportUpload => ({
  request: (a) => requestGuestIdentityUploadAction({ token, slot, ...a }),
  complete: (a) => completeGuestIdentityUploadAction({ token, slot, ...a }),
});

function Arrival({
  token,
  checkIn,
  readyFrom,
  arrival,
  guests,
  sent,
  onBack,
  onSaved,
}: OnlineCheckInProps & { onBack: (() => void) | null; onSaved: (time: string | null, guests: number) => void }) {
  const clocks = [...new Set([readyFrom, ...CLOCKS.filter((c) => c > readyFrom)])].slice(0, 5);
  const [time, setTime] = React.useState<string | null>(arrival);
  const [other, setOther] = React.useState(arrival !== null && !clocks.includes(arrival));
  const [unknown, setUnknown] = React.useState(false);
  const [count, setCount] = React.useState(guests);
  const [error, setError] = React.useState<string | null>(null);
  const [pending, start] = React.useTransition();
  const night = new Date(Date.parse(`${checkIn}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);

  function save() {
    if (!time && !unknown) return setError("Choose a time, or “I do not know yet”.");
    setError(null);
    start(async () => {
      if (token) {
        const r = await submitStayCheckinAction({ token, guestCount: count, eta: time ?? undefined }).catch(() => ({ ok: false as const, error: "Not sent. Check the connection and try again." }));
        if (!r.ok) return setError(r.error);
      }
      onSaved(time, count);
    });
  }

  return (
    <section className="ci-card">
      <h2>When will you reach the villa?</h2>
      <p className="lead">
        On {stayDay(checkIn)} the villa is ready from {readyFrom}. We will expect you at the time you choose.
      </p>
      <div className="clocks" role="group" aria-label="Arrival time">
        {clocks.map((c) => (
          <button
            key={c}
            type="button"
            aria-pressed={!other && time === c}
            onClick={() => {
              setOther(false);
              setUnknown(false);
              setTime(c);
            }}
          >
            {c}
          </button>
        ))}
        <button
          type="button"
          className="other"
          aria-pressed={other}
          onClick={() => {
            setOther(true);
            setUnknown(false);
          }}
        >
          Other
        </button>
        {!arrival && (
          <button
            type="button"
            className="wide"
            aria-pressed={unknown}
            onClick={() => {
              setUnknown(true);
              setOther(false);
              setTime(null);
            }}
          >
            I do not know yet
          </button>
        )}
      </div>
      {other && (
        <label className="field-row">
          Your time
          <input type="time" value={time ?? ""} onChange={(e) => setTime(e.target.value || null)} />
        </label>
      )}
      {time && time < "06:00" && (
        <p className="ci-note">
          That is the night from {stayDay(checkIn)} to {stayDay(night)}.
        </p>
      )}
      {time && time >= "06:00" && time < readyFrom && <p className="ci-note">The villa is ready from {readyFrom}. Ask the concierge if you can come in earlier.</p>}

      <div className="count">
        <span id="ci-count">Guests, children included</span>
        <div role="group" aria-labelledby="ci-count">
          <button type="button" onClick={() => setCount(count - 1)} disabled={count <= 1} aria-label="One guest less">
            <Minus size={18} aria-hidden />
          </button>
          <b aria-live="polite">{count}</b>
          <button type="button" onClick={() => setCount(count + 1)} disabled={count >= 30} aria-label="One guest more">
            <Plus size={18} aria-hidden />
          </button>
        </div>
      </div>
      {error && (
        <p className="ci-error" role="alert">
          {error}
        </p>
      )}
      <div className="ci-foot">
        <button type="button" className="btn btn-primary" onClick={save} disabled={pending}>
          {pending ? "Sending…" : sent ? "Save" : "Send check-in"}
        </button>
        {onBack && (
          <button type="button" className="btn btn-ghost" onClick={onBack}>
            Back
          </button>
        )}
      </div>
    </section>
  );
}

const WAIT: Record<Exclude<KeyState, { open: true }>["why"], (p: OnlineCheckInProps) => { title: string; text: string }> = {
  not_submitted: () => ({ title: "Thank you, we have it", text: "Our team looks at your check-in. The door code will appear here." }),
  in_review: (p) => ({
    title: "Thank you, we have it",
    text: p.today < p.checkIn ? `Our team looks at your check-in. The door code will appear here on ${stayDay(p.checkIn)}.` : "Our team is looking at your check-in now. The door code will appear here.",
  }),
  before_day: (p) => {
    const days = nightsBetween(p.today, p.checkIn);
    return { title: days === 1 ? "See you tomorrow" : `See you in ${days} days`, text: `You are checked in. The door code will appear here on ${stayDay(p.checkIn)}.` };
  },
  villa_not_ready: (p) => ({ title: "We are preparing the villa", text: `You are checked in. The door code appears here as soon as the villa is ready, usually by ${p.readyFrom}.` }),
  ended: () => ({ title: "This stay is over", text: "The door code no longer works. Write to the concierge if you forgot something." }),
};

function Result(props: OnlineCheckInProps & { missing: number[]; problems: AdultDoc[]; onPassport: (slot: number) => void; onArrival: () => void; onHere: () => void }) {
  const { token, keyState, here, today, checkIn, checkOut, arrival, missing, problems, phone, adults } = props;
  const router = useRouter();
  const [pending, start] = React.useTransition();
  const [error, setError] = React.useState<string | null>(null);
  const open = keyState.open;
  const why = keyState.open ? null : keyState.why;
  const over = why === "ended";
  const approved = open || why === "before_day" || why === "villa_not_ready";
  const words = why ? WAIT[why](props) : null;
  const onFile = adults - missing.length;

  function arrived() {
    setError(null);
    start(async () => {
      const r = token ? await confirmStayArrivalAction(token).catch(() => ({ ok: false as const, error: "Not sent. Try again." })) : { ok: true as const };
      if (!r.ok) return setError(r.error);
      props.onHere();
      router.refresh();
    });
  }

  return (
    <>
      <section className="ci-key" data-open={open ? "" : undefined}>
        <Link href={props.backHref} className="back" aria-label="Back to your stay">
          <ArrowLeft size={20} aria-hidden />
        </Link>
        <div className="shot" style={{ backgroundImage: `url(${props.photoUrl ? JSON.stringify(props.photoUrl) : "/os/bands/villa-pool-2.webp"})` }} />
        <div className="txt">
          <p className="k">
            {props.villaName}, {stayDay(checkIn)} to {stayDay(checkOut)}
          </p>
          <h1>{open ? (here ? "Your door code" : "Welcome, the villa is ready") : words!.title}</h1>
          {open ? props.doorCode : <p>{words!.text}</p>}
          {open && (
            <p className="s">
              Keep the code to yourself. If the door does not open, {phone ? <a href={`tel:${phone}`}>call us</a> : "write to the concierge"} and we will come and let you in.
            </p>
          )}
          {open && !here && today >= checkIn && (
            <button type="button" className="btn in" onClick={arrived} disabled={pending}>
              {pending ? "One moment…" : "I am in the villa"}
            </button>
          )}
          {error && (
            <p className="s" role="alert">
              {error}
            </p>
          )}
        </div>
      </section>

      {!here && !over && (
        <section className="ci-card">
          <StaySteps
            steps={[
              { label: "Check-in", value: "Sent", tone: "ok" },
              { label: "Our team", value: approved ? "Approved" : "Looking at it", tone: approved ? "ok" : "warn" },
              { label: "Door code", value: open ? "Ready" : today < checkIn ? `On ${stayDay(checkIn)}` : approved ? "Very soon" : "Next", tone: open ? "ok" : "quiet" },
            ]}
          />
          <dl className="ci-facts">
            <div>
              <dt>You arrive</dt>
              <dd>{arrival ?? "Time not set"}</dd>
              <button type="button" onClick={props.onArrival}>
                {arrival ? "Change" : "Choose a time"}
              </button>
            </div>
            {props.uploads && (
              <div data-todo={missing.length > 0 ? "" : undefined}>
                <dt>Passports</dt>
                <dd>
                  {onFile} of {adults}
                  {missing.length === 0 && <Check size={22} aria-label="All there" />}
                </dd>
                {missing.length > 0 && (
                  <button type="button" onClick={() => props.onPassport(missing[0])}>
                    {problems.length > 0 ? "Send a new photo" : "Add one"}
                  </button>
                )}
              </div>
            )}
          </dl>
          {missing.length > 0 && !problems.length && <p className="ci-note">You can also show the passport on arrival.</p>}
          {problems.map((d) => (
            <p key={d.slot} className="ci-error">
              {adults > 1 ? `Adult ${d.slot + 1}: ` : ""}
              {d.problem}
            </p>
          ))}
        </section>
      )}
      {props.children}
    </>
  );
}
