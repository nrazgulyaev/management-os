import Link from "next/link";
import type { CleaningReport } from "@/features/operations/cleaning-report";
import { clock } from "./report-words";

/** One cleaning as the manager checks it: what happened when, the photos with what the AI saw, and the cleaner's words. */
export function ReportPanel({ report, villa, cleaner, planned }: { report: CleaningReport; villa: string | null; cleaner: React.ReactNode; planned: string | null }) {
  const steps = [
    ["Taken", report.acceptedAt],
    ["On the way", report.onWayAt],
    ["Started", report.startedAt],
    ["Finished", report.finishedAt],
  ] as const;
  // What needs a look comes first, then what the AI could not see, then the rest.
  const order = { look: 0, unclear: 1, ok: 3 };
  const photos = [...report.photos].sort((a, b) => (a.verdict ? order[a.verdict] : 2) - (b.verdict ? order[b.verdict] : 2));
  const look = photos.filter((p) => p.verdict === "look").length;
  return (
    <section className="cl-report">
      <header>
        <div>
          <h2>{villa ?? "Cleaning"}</h2>
          {planned && <p>{planned}</p>}
        </div>
        <div className="who">{cleaner}</div>
        <ol>
          {steps.map(([name, at]) => (
            <li key={name} data-on={at ? "" : undefined}>
              <span>{name}</span>
              <b>{clock(at) ?? "not yet"}</b>
            </li>
          ))}
        </ol>
      </header>
      {photos.length > 0 && (
        <>
          <h3>
            Photos
            <small>{look > 0 ? `The AI asks you to look at ${look}. You decide.` : photos.some((p) => p.verdict) ? "The AI saw nothing wrong. You decide." : "Not looked at by the AI."}</small>
          </h3>
          <div className="shots">
            {photos.map((p) => (
              <a key={p.id} href={p.url ?? undefined} target="_blank" rel="noopener noreferrer" data-verdict={p.verdict ?? undefined}>
                <span style={p.url ? { backgroundImage: `url(${JSON.stringify(p.url)})` } : undefined} />
                <b>{p.finding ?? p.label ?? "Photo"}</b>
                {p.finding && p.label && <small>{p.label}</small>}
              </a>
            ))}
          </div>
        </>
      )}
      {report.notes.length > 0 && (
        <>
          <h3>From the cleaner</h3>
          <div className="notes">
            {report.notes.map((n) => (
              <article key={n.id} data-kind={n.kind}>
                <p>{n.bodyEn ?? n.body}</p>
                {n.bodyEn && <blockquote>{n.body}</blockquote>}
                <small>{[n.author, n.byVoice ? "by voice" : null, clock(n.at)].filter(Boolean).join(", ")}</small>
                {n.tasks.map((t) => (
                  <Link key={t.id} href={`/dashboard/operations/tasks/${t.id}`}>
                    {["completed", "approved"].includes(t.status) ? "Done" : "Task"}: {t.title}
                  </Link>
                ))}
              </article>
            ))}
          </div>
        </>
      )}
    </section>
  );
}
