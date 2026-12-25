import Link from "next/link";
import { APP_TIME_ZONE } from "@/lib/timezone";
import type { UpcomingTaskRow } from "@/lib/development/server/cabinets/dev-overview-queries";

const DAY_MS = 86_400_000;
const PAST_DAYS = 6;
const at = (iso: string) => Date.parse(`${iso.slice(0, 10)}T00:00:00Z`);
const short = (ms: number) => new Date(ms).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
const WORD: Record<UpcomingTaskRow["event"], string> = { late: "Late since", due: "Until", starts: "From" };

/** Unfinished work on one time scale: a few days back, today as a line, then `days` ahead. */
export function NextDays({ tasks, days }: { tasks: UpcomingTaskRow[]; days: number }) {
  const today = at(new Date().toLocaleDateString("en-CA", { timeZone: APP_TIME_ZONE }));
  const start = today - PAST_DAYS * DAY_MS;
  const total = (PAST_DAYS + days) * DAY_MS;
  const pos = (ms: number) => Math.min(100, Math.max(0, ((ms - start) / total) * 100));

  return (
    <div className="ahead" style={{ "--today": `${pos(today)}%` } as React.CSSProperties}>
      <div className="scale" aria-hidden>
        <b style={{ left: `${pos(today)}%` }}>Today</b>
        {[10, 20].map((n) => (
          <span key={n} style={{ left: `${pos(today + n * DAY_MS)}%` }}>{short(today + n * DAY_MS)}</span>
        ))}
      </div>
      <ul>
        {tasks.map((t) => {
          const from = pos(at(t.start));
          const to = pos(at(t.finish) + DAY_MS);
          return (
            <li key={t.taskId} data-event={t.event}>
              <Link href={`/development-os/projects/${t.projectSlug}/schedule`}>
                <span className="t"><b>{t.name}</b><small>{t.projectName}</small></span>
                <span className="d">{WORD[t.event]} {short(at(t.date))}</span>
                <span className="track" aria-hidden>
                  {t.event === "late" && <u style={{ left: `${from}%`, width: `${pos(today) - from}%` }} />}
                  <i
                    data-before={at(t.start) < start ? "" : undefined}
                    data-after={at(t.finish) + DAY_MS > start + total ? "" : undefined}
                    style={{ left: `${from}%`, width: `${Math.max(2, to - from)}%` }}
                  />
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
