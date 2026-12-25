import Link from "next/link";
import type { CleaningPlan } from "@/features/operations/cleaning-plan";
import { hhmm, minutesWords } from "./words";

const HOUR = 3_600_000;
const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join("");

interface Bar {
  taskId: string;
  villaId: string;
  start: Date;
  end: Date;
  state: "done" | "doing" | "given" | "proposed";
  late: number;
}

/** The day of every cleaner on one scale of hours. */
export function CleaningTimeline({ plan }: { plan: CleaningPlan }) {
  const villa = new Map(plan.villas.map((v) => [v.villaId, v]));
  const bars = new Map<string | null, Bar[]>();
  const add = (cleanerId: string | null, b: Bar) => (bars.get(cleanerId) ?? bars.set(cleanerId, []).get(cleanerId)!).push(b);
  for (const f of plan.finished) add(f.cleanerId, { ...f, state: "done", late: 0 });
  for (const s of plan.slots) add(s.cleanerId, { ...s, state: s.kind });

  const all = [...bars.values()].flat();
  const floor = (t: number) => Math.floor(t / HOUR) * HOUR;
  const from = Math.min(plan.clock.opens.getTime(), ...all.map((b) => floor(b.start.getTime())));
  const to = Math.max(plan.clock.closes.getTime(), ...all.map((b) => floor(b.end.getTime() + HOUR - 1)));
  const hours = Math.round((to - from) / HOUR);
  const x = (d: Date) => ((d.getTime() - from) / (to - from)) * 100;
  const now = plan.clock.now.getTime();

  const rows = [
    ...plan.cleaners.map((c) => ({ id: c.id as string | null, name: c.name, bars: bars.get(c.id) ?? [] })),
    ...(bars.has(null) ? [{ id: null, name: "Nobody yet", bars: bars.get(null)! }] : []),
  ];

  return (
    <div className="cl-scroll" tabIndex={0} role="group" aria-label="Cleaners by hour">
      <div className="cl" style={{ "--hours": hours } as React.CSSProperties}>
        <div className="cl-row head" aria-hidden>
          <span />
          <div className="track">
            {Array.from({ length: hours }, (_, i) => (
              <span key={i}>{hhmm(new Date(from + i * HOUR))}</span>
            ))}
          </div>
        </div>
        {rows.map((r) => {
          const minutes = r.bars.reduce((n, b) => n + Math.round((b.end.getTime() - b.start.getTime()) / 60_000), 0);
          return (
            <div key={r.id ?? "none"} className="cl-row" data-nobody={r.id ? undefined : ""}>
              <div className="who">
                <i aria-hidden>{r.id ? initials(r.name) : "?"}</i>
                <span>
                  <b>{r.name}</b>
                  <small>{r.bars.length === 0 ? "free all day" : `${r.bars.length} ${r.bars.length === 1 ? "villa" : "villas"}, ${minutesWords(minutes)}`}</small>
                </span>
              </div>
              <div className="track">
                {r.bars.map((b) => {
                  const v = villa.get(b.villaId);
                  const guest = v?.arriving && !v.arriving.here ? `guest ${hhmm(v.arriving.at)}` : null;
                  const time = `${hhmm(b.start)} to ${hhmm(b.end)}`;
                  return (
                    <Link
                      key={b.taskId}
                      href={`/dashboard/operations/housekeeping/${b.taskId}`}
                      className="cl-bar"
                      data-state={b.state}
                      data-late={b.late > 0 ? "" : undefined}
                      style={{ left: `${x(b.start)}%`, width: `${x(b.end) - x(b.start)}%` }}
                      title={[v?.villaCode, time, guest, b.late > 0 ? `${minutesWords(b.late)} late` : null].filter(Boolean).join(", ")}
                    >
                      <b>{v?.villaCode ?? "Villa"}</b>
                      <small>{b.state === "done" ? "done" : (guest ?? time)}</small>
                    </Link>
                  );
                })}
              </div>
            </div>
          );
        })}
        {now > from && now < to && (
          <div className="cl-now" aria-hidden>
            <i style={{ left: `${x(plan.clock.now)}%` }}>
              <span>{hhmm(plan.clock.now)}</span>
            </i>
          </div>
        )}
      </div>
    </div>
  );
}

export function TimelineKey({ plan }: { plan: CleaningPlan }) {
  const has = (f: (s: CleaningPlan["slots"][number]) => boolean) => plan.slots.some(f);
  const items: [string, string][] = [];
  if (plan.finished.length > 0) items.push(["done", "Done"]);
  if (has((s) => s.kind === "doing")) items.push(["doing", "Being cleaned"]);
  if (has((s) => s.kind === "given")) items.push(["given", "Given out"]);
  if (has((s) => s.kind === "proposed")) items.push(["proposed", "Suggested, nobody has it yet"]);
  if (has((s) => s.late > 0)) items.push(["late", "Later than the guest"]);
  return (
    <ul className="nt-key">
      {items.map(([k, label]) => (
        <li key={k}>
          <i className="cl-key" data-state={k} />
          {label}
        </li>
      ))}
    </ul>
  );
}
