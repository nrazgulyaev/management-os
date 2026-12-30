import Link from "next/link";
import { DateTile, FigureStrip, StateDot, WorkCard, WorkEmpty, WorkHead } from "@/components/dashboard/work-page";
import { OperationsRowActions } from "@/components/dashboard/operations/operations-row-actions";
import { GeneratePreventiveButton } from "@/components/operations/generate-preventive-button";
import { PreventiveAddButton } from "@/components/operations/preventive-add-button";
import { listAppUsers } from "@/features/auth/users-service";
import { everySaid, prioritySaid } from "@/features/operations/ops-words";
import { listChecklistTemplates, listPreventiveSchedules } from "@/features/operations/services";
import { listProjects } from "@/features/projects/services";
import { listVillas } from "@/features/villas/services";
import { humanize } from "@/lib/display";
import { baliDate, nightsBetween } from "@/lib/stay-dates";

export const metadata = { title: "Planned care" };
export const dynamic = "force-dynamic";

export default async function PreventiveSchedulesPage() {
  const [schedules, villas, projects, users, templates] = await Promise.all([
    listPreventiveSchedules({ limit: 200 }),
    listVillas(),
    listProjects(),
    listAppUsers(),
    listChecklistTemplates(),
  ]);
  const today = baliDate();
  const nameOf = new Map(villas.map((v) => [v.id, v.name]));
  const add = (
    <PreventiveAddButton
      villas={villas.map((v) => ({ id: v.id, label: `${v.unitCode} · ${v.projectName}` }))}
      projects={projects.map((p) => ({ id: p.id, label: p.name }))}
      templates={templates.map((t) => ({ id: t.id, label: t.name }))}
      appUsers={users.map((u) => ({ id: u.id, label: `${u.fullName} · ${u.email}` }))}
    />
  );
  const on = schedules.filter((s) => s.status === "active").sort((a, b) => a.nextDueOn.localeCompare(b.nextDueOn));
  const off = schedules.filter((s) => s.status !== "active");
  const days = (iso: string) => (iso < today ? -nightsBetween(iso, today) : nightsBetween(today, iso));
  const due = on.filter((s) => s.nextDueOn <= today);
  const month = on.filter((s) => s.nextDueOn > today && days(s.nextDueOn) <= 30);
  const later = on.filter((s) => days(s.nextDueOn) > 30);
  const nobody = on.filter((s) => !s.assignedTo).length;

  const row = (s: (typeof schedules)[number]) => {
    const left = days(s.nextDueOn);
    const active = s.status === "active";
    return (
      <li key={s.id} data-past={!active || undefined}>
        <DateTile iso={s.nextDueOn} tone={!active ? "quiet" : left <= 0 ? "danger" : undefined} />
        <div className="who">
          <b>{s.name}</b>
          <small>{[(s.villaId && nameOf.get(s.villaId)) || s.villaCode || s.projectName, humanize(s.category), (s.priority === "high" || s.priority === "urgent") && prioritySaid(s.priority)].filter(Boolean).join(", ")}</small>
        </div>
        <div className="when">
          <b>{everySaid(s.frequency, s.intervalDays)}</b>
          <small>{s.assignedToName ?? "Nobody is chosen"}</small>
        </div>
        <StateDot tone={!active ? "quiet" : left < 0 ? "danger" : left === 0 ? "warn" : "ok"}>
          {!active ? humanize(s.status) : left < 0 ? `${-left} ${left === -1 ? "day" : "days"} late` : left === 0 ? "Today" : left === 1 ? "Tomorrow" : `In ${left} days`}
        </StateDot>
        <div className="menu">
          <OperationsRowActions
            kind="preventive"
            row={{
              id: s.id,
              displayName: s.name,
              values: {
                name: s.name,
                category: s.category,
                villaId: s.villaId ?? "",
                projectId: s.projectId ?? "",
                checklistTemplateId: s.checklistTemplateId ?? "",
                frequency: s.frequency,
                intervalDays: s.intervalDays ?? "",
                nextDueOn: s.nextDueOn,
                priority: s.priority,
                assignedTo: s.assignedTo ?? "",
              },
            }}
          />
        </div>
      </li>
    );
  };

  return (
    <div className="work">
      <WorkHead
        crumb={{ href: "/dashboard/operations", label: "Operations" }}
        title="Planned care"
        lead="Work that repeats: AC service, pool, pest control, checks. A task appears by itself on the day it is due."
        actions={
          schedules.length > 0 && (
            <>
              <Link className="btn btn-secondary" href="/dashboard/operations/preventive/calendar">
                Calendar
              </Link>
              <GeneratePreventiveButton />
              {add}
            </>
          )
        }
      />
      {schedules.length === 0 ? (
        <WorkEmpty photo="villa-pool-2" title="Nothing is planned yet" actions={add}>
          Add work that repeats, and nobody has to remember it.
        </WorkEmpty>
      ) : (
        <>
          <FigureStrip
            lead={{ label: "Due now", value: due.length, sub: due.length > 0 ? "Make the tasks and give them to people" : "Nothing is late" }}
            rest={[
              { label: "In the next 30 days", value: month.length, sub: "Jobs" },
              { label: "Nobody is chosen", value: nobody, sub: "Pick a worker", tone: nobody > 0 ? "warn" : undefined },
              { label: "All plans", value: on.length, sub: "Repeat by themselves" },
            ]}
          />
          <WorkCard title="Plans" count={schedules.length}>
            {[
              { title: "Due now", rows: due },
              { title: "In the next 30 days", rows: month },
              { title: "Later", rows: later },
              { title: "Not used", rows: off },
            ]
              .filter((g) => g.rows.length > 0)
              .map((g) => (
                <section key={g.title} className="work-group">
                  <h3>
                    {g.title} <span>{g.rows.length}</span>
                  </h3>
                  <ul className="stays repairs">{g.rows.map(row)}</ul>
                </section>
              ))}
          </WorkCard>
        </>
      )}
    </div>
  );
}
