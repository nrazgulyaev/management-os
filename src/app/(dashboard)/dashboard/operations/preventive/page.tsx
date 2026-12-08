import Link from "next/link";
import { DbStatusNotice } from "@/components/admin/db-status";
import { ScheduleCard } from "@/components/operations/schedule-card";
import { GeneratePreventiveButton } from "@/components/operations/generate-preventive-button";
import { PreventiveAddButton } from "@/components/operations/preventive-add-button";
import {
  listChecklistTemplates,
  listPreventiveSchedules,
} from "@/features/operations/services";
import { listVillas } from "@/features/villas/services";
import { listProjects } from "@/features/projects/services";
import { listAppUsers } from "@/features/auth/users-service";
import { OperationsRowActions } from "@/components/dashboard/operations/operations-row-actions";
import { NoItemsYet } from "@/components/ui/primitives";

export const metadata = { title: "Operations · Preventive" };
export const dynamic = "force-dynamic";

export default async function PreventiveSchedulesPage() {
  const [schedules, villas, projects, users, templates] = await Promise.all([
    listPreventiveSchedules({ limit: 200 }),
    listVillas(),
    listProjects(),
    listAppUsers(),
    listChecklistTemplates(),
  ]);
  const villaOpts = villas.map((v) => ({ id: v.id, label: `${v.unitCode} · ${v.projectName}` }));
  const projectOpts = projects.map((p) => ({ id: p.id, label: p.name }));
  const userOpts = users.map((u) => ({ id: u.id, label: `${u.fullName} · ${u.email}` }));
  const templateOpts = templates.map((t) => ({ id: t.id, label: t.name }));
  return (
    <div className="flex flex-col gap-8">
      <div className="page-header">
        <div className="left">
          <div className="crumb">
            <Link href="/dashboard/operations">Operations</Link> /{" "}
            <span>Preventive</span>
          </div>
          <h1>Preventive maintenance</h1>
          <p className="text-[13px] text-ink-3 mt-2 max-w-[680px]">
            Recurring inspections and services. The runtime mints tasks when
            schedules come due.
          </p>
        </div>
        <div className="actions">
          <div className="flex gap-2">
            <Link className="btn btn-ghost" href="/dashboard/operations/preventive/calendar">
              Calendar
            </Link>
            <GeneratePreventiveButton />
            <PreventiveAddButton
              villas={villaOpts}
              projects={projectOpts}
              templates={templateOpts}
              appUsers={userOpts}
            />
          </div>
        </div>
      </div>
      <DbStatusNotice />
      <div className="flex flex-col gap-2">
        {schedules.length === 0 ? (
          <NoItemsYet
            entityLabel="preventive schedules"
            description="Set up recurring inspections and services to stop tracking them in spreadsheets."
            addHref="/dashboard/operations/preventive/new"
            addLabel="New schedule"
          />
        ) : (
          schedules.map((s) => (
            <div key={s.id} className="relative">
              <ScheduleCard schedule={s} />
              <div className="absolute top-3 right-3 z-10">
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
            </div>
          ))
        )}
      </div>
    </div>
  );
}
