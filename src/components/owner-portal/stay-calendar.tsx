"use client";

import * as React from "react";
import Link from "next/link";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { askForStayAction, previewStayAction, type StayPreview } from "@/features/owner-portal/stay-actions";
import { MONTHS_AHEAD, addDays, addMonths, barIn, daysIn, freeLeft, nightOf, noLimit, stayProblem, type CalendarVilla } from "@/features/owner-portal/stay-pure";
import { nightsBetween, stayDay } from "@/lib/stay-dates";

const monthName = (ym: string, long = true) => new Intl.DateTimeFormat("en-GB", { month: "long", year: long ? "numeric" : undefined, timeZone: "UTC" }).format(new Date(`${ym}-01T00:00:00Z`));
const nights = (n: number) => `${n} ${n === 1 ? "night" : "nights"}`;
const WEEK = ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"];
const LEGEND = [["guest", "Guests"], ["mine", "Your stay"], ["asked", "Waiting for an answer"], ["closed", "Closed"]] as const;

export function OwnerStayCalendar({ today, villas, initialVilla }: { today: string; villas: CalendarVilla[]; initialVilla?: string }) {
  const first = today.slice(0, 7);
  const [month, setMonth] = React.useState(first);
  const [villaId, setVillaId] = React.useState(villas.find((v) => v.id === initialVilla)?.id ?? villas[0].id);
  const [from, setFrom] = React.useState<string | null>(null);
  const [to, setTo] = React.useState<string | null>(null);
  const [problem, setProblem] = React.useState<string | null>(null);
  const [asked, setAsked] = React.useState<{ id: string; from: string; to: string } | null>(null);
  const villa = villas.find((v) => v.id === villaId) ?? villas[0];
  const last = addMonths(first, MONTHS_AHEAD - 2);

  const clear = () => {
    setFrom(null);
    setTo(null);
    setProblem(null);
  };
  const choose = (id: string) => {
    if (id !== villaId) clear();
    setVillaId(id);
  };
  const pick = (day: string) => {
    setAsked(null);
    if (from && !to && day > from) {
      const wrong = stayProblem(villa, from, day, today);
      setProblem(wrong);
      if (!wrong) setTo(day);
      return;
    }
    const wrong = stayProblem(villa, day, addDays(day, 1), today);
    setProblem(wrong);
    setFrom(wrong ? null : day);
    setTo(null);
  };

  return (
    <>
      <section className="work-card own-occ" aria-label="Who stays when">
        <div className="own-top">
          <h2>{monthName(month)}</h2>
          <div className="own-nav">
            <button type="button" aria-label="Previous month" disabled={month <= first} onClick={() => setMonth(addMonths(month, -1))}>
              <ChevronLeft aria-hidden />
            </button>
            <button type="button" aria-label="Next month" disabled={month >= last} onClick={() => setMonth(addMonths(month, 1))}>
              <ChevronRight aria-hidden />
            </button>
          </div>
          <ul className="own-key">
            {LEGEND.map(([kind, label]) => (
              <li key={kind} data-kind={kind}>
                {label}
              </li>
            ))}
          </ul>
        </div>
        <Schedule month={month} today={today} villas={villas} villaId={villa.id} onVilla={choose} />
      </section>

      <section className="stay-pick" aria-label="Choose dates for your own stay">
        <div className="stay-months">
          {[month, addMonths(month, 1)].map((ym) => (
            <Month key={ym} ym={ym} villa={villa} today={today} from={from} to={to} onPick={pick} />
          ))}
        </div>
        <Side key={`${villa.id}:${from}:${to}`} villa={villa} month={month} from={from} to={to} problem={problem} asked={asked} onClear={clear} onAsked={(id) => { setAsked({ id, from: from!, to: to! }); clear(); }} />
      </section>
    </>
  );
}

function Schedule({ month, today, villas, villaId, onVilla }: { month: string; today: string; villas: CalendarVilla[]; villaId: string; onVilla: (id: string) => void }) {
  const n = daysIn(month);
  const grid = { gridTemplateColumns: `repeat(${n * 2}, minmax(0, 1fr))` };
  return (
    <div className="own-rows">
      <div className="own-days" aria-hidden>
        <span />
        <div style={{ gridTemplateColumns: `repeat(${n}, minmax(0, 1fr))` }}>
          {Array.from({ length: n }, (_, i) => (
            <i key={i} data-today={`${month}-${String(i + 1).padStart(2, "0")}` === today || undefined} data-few={i % 5 === 0 || undefined}>
              {i + 1}
            </i>
          ))}
        </div>
      </div>
      {villas.map((v) => (
        <div key={v.id} className="own-row" data-on={v.id === villaId || undefined}>
          <button type="button" aria-pressed={v.id === villaId} onClick={() => onVilla(v.id)}>
            <b>{v.name ?? v.code}</b>
            {(v.name || v.pool) && <small>{[v.name && v.code, v.pool && `pool ${v.pool.name}`].filter(Boolean).join(", ")}</small>}
          </button>
          <ol style={grid}>
            {v.ranges.map((r) => {
              const bar = barIn(month, r);
              return bar ? (
                <li key={`${r.kind}${r.from}${r.to}`} data-kind={r.kind} style={{ gridColumn: `${bar.start + 1} / ${bar.end + 1}` }} title={`${r.label}, ${stayDay(r.from)} to ${stayDay(r.to)}`}>
                  <span>{r.label}</span>
                  <span className="sr-only">
                    , {stayDay(r.from)} to {stayDay(r.to)}
                  </span>
                </li>
              ) : null;
            })}
          </ol>
        </div>
      ))}
    </div>
  );
}

function Month({ ym, villa, today, from, to, onPick }: { ym: string; villa: CalendarVilla; today: string; from: string | null; to: string | null; onPick: (day: string) => void }) {
  const lead = (new Date(`${ym}-01T00:00:00Z`).getUTCDay() + 6) % 7;
  return (
    <div className="stay-month">
      <h3>{monthName(ym)}</h3>
      <div className="stay-grid">
        {WEEK.map((d) => (
          <span key={d} aria-hidden>
            {d}
          </span>
        ))}
        {Array.from({ length: daysIn(ym) }, (_, i) => {
          const day = `${ym}-${String(i + 1).padStart(2, "0")}`;
          const night = nightOf(villa.ranges, day);
          const past = day < today;
          // The day of leaving may be the day somebody else arrives.
          const leaving = Boolean(from && !to && day > from && !stayProblem(villa, from, day, today));
          const taken = Boolean(night) && !(night?.kind === "guest" && villa.canMoveGuests);
          const mark = day === from ? "from" : day === to ? "to" : from && to && day > from && day < to ? "in" : undefined;
          return (
            <button
              key={day}
              type="button"
              style={i === 0 ? { gridColumnStart: lead + 1 } : undefined}
              data-kind={past ? undefined : night?.kind}
              data-mark={mark}
              data-today={day === today || undefined}
              disabled={past || (taken && !leaving && !mark)}
              aria-pressed={Boolean(mark)}
              aria-label={`${stayDay(day)}${night ? `, ${night.label}` : past ? "" : ", free"}`}
              onClick={() => onPick(day)}
            >
              {i + 1}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function Side({ villa, month, from, to, problem, asked, onClear, onAsked }: { villa: CalendarVilla; month: string; from: string | null; to: string | null; problem: string | null; asked: { id: string; from: string; to: string } | null; onClear: () => void; onAsked: (id: string) => void }) {
  const [preview, setPreview] = React.useState<StayPreview | null>(null);
  const [guests, setGuests] = React.useState("2");
  const [note, setNote] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [busy, start] = React.useTransition();
  React.useEffect(() => {
    if (!from || !to) return;
    let live = true;
    previewStayAction({ villaId: villa.id, from, to })
      .then((r) => live && (r.ok ? setPreview(r.preview) : setError(r.error)))
      .catch(() => null);
    return () => {
      live = false;
    };
  }, [villa.id, from, to]);

  const year = (from ?? month).slice(0, 4);
  const left = freeLeft(villa, year);
  const wrong = error ?? problem;
  return (
    <aside className="stay-side">
      <p className="k">{villa.name ? `${villa.name}, ${villa.code}` : villa.code}</p>
      {villa.pool && !from && !asked && (
        <p>
          In the pool {villa.pool.name}: {villa.pool.others > 0 ? `income is shared equally with ${villa.pool.others} other ${villa.pool.others === 1 ? "villa" : "villas"}.` : "it is the only villa there so far."}
        </p>
      )}
      {from && to ? (
        <h2>
          {stayDay(from)} to {stayDay(to)}
        </h2>
      ) : from ? (
        <h2>From {stayDay(from)}</h2>
      ) : asked ? (
        <h2>We have your request</h2>
      ) : (
        <h2>Choose your dates</h2>
      )}
      {asked && !from ? (
        <>
          <p>
            {stayDay(asked.from)} to {stayDay(asked.to)}. The team will answer here and in your inbox. The dates are yours once they approve.
          </p>
          <Link className="stay-go" href={`/owner/stays/${asked.id}`}>
            Open the request
          </Link>
        </>
      ) : from && to ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            setError(null);
            start(async () => {
              const r = await askForStayAction({ villaId: villa.id, from, to, guests: Number(guests), note }).catch(() => ({ ok: false as const, error: "That did not work. Try again." }));
              if (r.ok) onAsked(r.id);
              else setError(r.error);
            });
          }}
        >
          <p aria-live="polite">{preview ? <Cost preview={preview} agreed={villa.freeNights !== null} /> : nights(nightsBetween(from, to))}</p>
          {villa.pool && <p>On these nights your villa is out of the pool {villa.pool.name} and gets no part of its income. Cleanings above the included number are added to your bill. Then it goes back into the pool.</p>}
          <label>
            <span>People</span>
            <input type="number" min={1} max={40} required value={guests} onChange={(e) => setGuests(e.target.value)} />
          </label>
          <label>
            <span>Anything we should prepare</span>
            <textarea rows={2} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
          </label>
          {wrong && <p role="alert">{wrong}</p>}
          <button type="submit" className="stay-go" disabled={busy}>
            {busy ? "Sending…" : "Ask for these dates"}
          </button>
          <button type="button" className="stay-clear" onClick={onClear}>
            Choose other dates
          </button>
        </form>
      ) : (
        <>
          <p>{from ? "Now choose the day you leave." : "Press the day you arrive, then the day you leave."}</p>
          {wrong && <p role="alert">{wrong}</p>}
          <p className="stay-left">
            {noLimit(villa) ? (
              <>
                <b>No limit</b> of nights. You pay nothing for them, only the <Link href="/owner/service-charge">service charge</Link> of the month as usual.
              </>
            ) : left === null ? (
              "Your free nights are not agreed yet. The team will tell you the cost when they answer."
            ) : (
              <>
                <b>{left}</b> of {nights(villa.freeNights!)} a year still free in {year}
              </>
            )}
          </p>
        </>
      )}
    </aside>
  );
}

function Cost({ preview: p, agreed }: { preview: StayPreview; agreed: boolean }) {
  const money = p.charge && p.charge.minor > 0 ? new Intl.NumberFormat("en-US", { style: "currency", currency: p.charge.currency }).format(p.charge.minor / 100) : null;
  if (p.noLimit) return <>{nights(p.nights)} at no cost. The service charge of the month is paid as usual{p.costsAfter ? ", and cleaning, water and electricity of the stay are added after it" : ""}.</>;
  return (
    <>
      {nights(p.nights)}
      {agreed ? (p.paid === 0 ? ", all from your free nights." : p.free === 0 ? ", outside your free nights." : `: ${p.free} free, ${p.paid} outside your free nights.`) : ". Your free nights are not agreed yet, so the team will tell you the cost."}
      {money && ` About ${money} on your statement.`}
      {p.costsAfter && " Cleaning, water and electricity are added after the stay."}
    </>
  );
}
