import Link from "next/link";
import { StateDot, VillaThumb, type Tone } from "@/components/dashboard/work-page";
import { humanize } from "@/lib/display";
import { stayDay } from "@/lib/stay-dates";

export interface TaskCardData {
  id: string;
  taskCode: string;
  title: string;
  category: string;
  priority: string;
  status: string;
  villaCode: string | null;
  scheduledFor: string | null;
  dueAt?: string | null;
  assignedToName: string | null;
}

const STATUS: Record<string, { tone: Tone; words: string }> = {
  open: { tone: "quiet", words: "Not started" },
  scheduled: { tone: "quiet", words: "Planned" },
  in_progress: { tone: "warn", words: "In progress" },
  blocked: { tone: "danger", words: "Blocked" },
  needs_review: { tone: "danger", words: "To check" },
  completed: { tone: "ok", words: "Done" },
  approved: { tone: "ok", words: "Checked" },
  cancelled: { tone: "quiet", words: "Cancelled" },
};

const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join("");

/** One task as a line of a `.stays.tasks` list. The whole line opens it; the menu stays on top. */
export function TaskCard({
  task,
  href,
  photo,
  showDay = true,
  menu,
  pick,
}: {
  task: TaskCardData;
  href: string;
  photo?: string;
  /** Off where the heading above already names the day. */
  showDay?: boolean;
  menu?: React.ReactNode;
  /** Button that chooses the cleaner, in place of the plain name. */
  pick?: React.ReactNode;
}) {
  const state = STATUS[task.status] ?? { tone: "quiet" as const, words: String(humanize(task.status)) };
  const urgent = task.priority === "urgent" || task.priority === "high";
  return (
    <li>
      <VillaThumb url={photo} code={task.villaCode} />
      <div className="who">
        <Link href={href}>{task.title}</Link>
        <small>
          {urgent && <b className="hot">{task.priority === "urgent" ? "Urgent" : "High priority"}</b>}
          {[task.villaCode, showDay && task.scheduledFor ? stayDay(task.scheduledFor) : null, task.taskCode].filter(Boolean).join(" · ")}
        </small>
      </div>
      <span className="by" data-empty={task.assignedToName ? undefined : ""}>
        {task.assignedToName && (
          <i aria-hidden>{initials(task.assignedToName)}</i>
        )}
        {pick ?? task.assignedToName ?? "Nobody yet"}
      </span>
      <StateDot tone={state.tone}>{state.words}</StateDot>
      {menu && <div className="menu">{menu}</div>}
    </li>
  );
}
