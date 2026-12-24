import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { Forbidden } from "@/components/ui/state";
import { ToolSwitch } from "@/components/calendar/tool-switch";
import { getCurrentUserContext, hasPermission } from "@/features/auth/permissions";
import { listStaff } from "@/features/inbox/inbox-queries";
import { listBookingAutomationRules } from "@/features/booking-automation/services";
import { previewAutomation, toAutomationRule, type PreviewRow } from "@/features/guest-journey/runner";
import { listAutomationHistory, listBuilderOptions, listGuestJourneyRules, type AutomationHistoryRow } from "@/features/guest-journey/services";
import { describeDelay, EVENT_LABEL, GRACE_HOURS, type ActionType } from "@/features/guest-journey/rules-pure";
import { RECIPES } from "@/features/guest-journey/schema";
import type { GuestJourneyRule } from "@/lib/db/schema/guest-journey";
import { safeQuery } from "@/lib/development/safe-query";
import { AutomationButton } from "./automation-buttons";
import { AutomationBuilder } from "./automation-builder";
import { GuestJourneyRuleAddButton } from "./rule-add-button";

/** The automation screens, shown when the company has switched automations on. */

const LIST = "/dashboard/guest-journey/rules";
const ACTION_LABEL: Record<ActionType, string> = { send_message: "Message to guest", create_task: "Task", notify_team: "Tell the team" };
const STATUS: Record<string, { label: string; tone: "success" | "warning" | "neutral" | "info" }> = {
  draft: { label: "Draft · not running", tone: "info" },
  active: { label: "On", tone: "success" },
  paused: { label: "Paused", tone: "warning" },
  archived: { label: "Removed", tone: "neutral" },
};

const bali = (d: Date | null) =>
  d ? d.toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Makassar" }) : "—";

function Header({ title, crumb, children }: { title: string; crumb?: string; children?: React.ReactNode }) {
  return (
    <div className="page-header">
      <div className="left">
        <div className="crumb">
          <Link href="/dashboard/guest-journey">Guest journey</Link> / {crumb ? <Link href={LIST}>Automations</Link> : <span>Automations</span>}
          {crumb && <> / <span>{crumb}</span></>}
        </div>
        <h1>{title}</h1>
      </div>
      <div className="actions flex flex-wrap items-center gap-2">{children}</div>
    </div>
  );
}

function Row({ name, href, detail, status, extra }: { name: string; href?: string; detail: string; status: string; extra?: React.ReactNode }) {
  const s = STATUS[status] ?? { label: status, tone: "neutral" as const };
  return (
    <li className="card px-4 py-3 flex flex-wrap items-center gap-3">
      <div className="min-w-0 flex-1 basis-[220px]">
        {href ? (
          <Link href={href} className="font-medium hover:text-terra inline-flex items-center min-h-11">
            {name}
          </Link>
        ) : (
          <span className="font-medium">{name}</span>
        )}
        <div className="text-xs text-ink-3 break-words">{detail}</div>
      </div>
      <Badge tone={s.tone}>{s.label}</Badge>
      {extra}
    </li>
  );
}

const describeRule = (r: GuestJourneyRule) => {
  const rule = toAutomationRule(r);
  return `${ACTION_LABEL[rule.action]} · ${EVENT_LABEL[rule.event]} · ${describeDelay(rule.event, rule.delay)}`;
};

export async function AutomationList() {
  const ctx = await getCurrentUserContext();
  const canWrite = hasPermission(ctx, "guest_journey.write");
  const [rules, taskRules] = await Promise.all([
    safeQuery("automations.rules", listGuestJourneyRules(), []),
    safeQuery("automations.taskRules", listBookingAutomationRules(), []),
  ]);
  const live = rules.filter((r) => r.status !== "archived");
  const have = new Set(live.map((r) => (r.payloadJson as { recipe?: string } | null)?.recipe));
  return (
    <>
      <Header title="Automations">
        {canWrite && (
          <Link href={`${LIST}/new`} className="btn btn-accent min-h-11">
            New automation
          </Link>
        )}
        {canWrite && <GuestJourneyRuleAddButton label="New stay-page suggestion" />}
        {hasPermission(ctx, "channels.write") && <ToolSwitch tool="automations" on={false} label="Switch automations off" />}
      </Header>
      <p className="text-[13px] text-ink-3 mb-4 max-w-[760px]">
        Something happens, we check your conditions, wait, then act. Rules are checked every 15 minutes; times are Bali time.
      </p>
      <ul className="flex flex-col gap-2">
        {live.length + taskRules.length === 0 && (
          <li className="card px-4 py-6 text-sm text-ink-3">Nothing here yet. Add a ready rule below or make your own.</li>
        )}
        {live.map((r) =>
          r.actionType === "suggestion" ? (
            <Row
              key={r.id}
              name={r.name}
              href={`${LIST}/${r.id}`}
              detail={`Suggestion on the guest's stay page · ${r.triggerAnchor.replace(/_/g, " ")} ${r.offsetMinutes} min · run by hand from the run log`}
              status={r.status}
            />
          ) : (
            <Row key={r.id} name={r.name} href={`${LIST}/${r.id}`} detail={describeRule(r)} status={r.status} />
          ),
        )}
        {taskRules.map((r) => (
          <Row
            key={r.id}
            name={r.ruleName}
            detail={`Task when a booking is made · ${r.taskCategory.replace(/_/g, " ")}${r.villaCode ? ` · ${r.villaCode}` : ""}`}
            status={r.status}
            extra={
              hasPermission(ctx, "automation.write") && r.status !== "archived" ? (
                <AutomationButton kind="taskRule" fields={{ id: r.id, on: String(r.status !== "active") }} label={r.status === "active" ? "Pause" : "Switch on"} />
              ) : null
            }
          />
        ))}
      </ul>
      {canWrite && (
        <section className="mt-6">
          <h2 className="display text-[20px] font-normal mb-2">Ready rules</h2>
          <p className="text-xs text-ink-3 mb-3">Each is added as a draft. Read it, look at the preview, then decide.</p>
          <ul className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {RECIPES.map((r) => (
              <li key={r.key} className="card px-4 py-3 flex flex-col gap-2 items-start">
                <div className="font-medium text-sm">{r.name}</div>
                <div className="text-xs text-ink-3">{r.hint}</div>
                {have.has(r.key) ? (
                  <span className="text-xs text-ink-3">Already in your list.</span>
                ) : (
                  <AutomationButton kind="recipe" fields={{ recipe: r.key }} label="Add as draft" />
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

export async function AutomationBuilderPage({ organizationId, rule }: { organizationId: string; rule?: GuestJourneyRule }) {
  const [options, staff] = await Promise.all([listBuilderOptions(organizationId), safeQuery("automations.staff", listStaff(organizationId), [])]);
  return (
    <>
      <Header title={rule ? "Change automation" : "New automation"} crumb={rule ? rule.name : "New"} />
      <AutomationBuilder options={{ ...options, staff }} value={rule ? { ...toAutomationRule(rule), name: rule.name } : undefined} />
    </>
  );
}

function PreviewItem({ p }: { p: PreviewRow }) {
  return (
    <li className="card px-4 py-3">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <Badge tone={p.result === "skip" ? "warning" : p.when === "will" ? "success" : "neutral"}>
          {p.result === "skip" ? (p.when === "will" ? "Would be skipped" : "Would have been skipped") : p.when === "will" ? "Will happen" : "Past · nothing is sent"}
        </Badge>
        <span className="tabular-nums">{bali(p.due)}</span>
        <Link href={`/dashboard/bookings/${p.bookingId}`} className="font-mono text-xs hover:text-terra inline-flex items-center min-h-11">
          {p.bookingCode}
        </Link>
        <span className="text-xs text-ink-3">
          {p.guestName ?? "Guest not named"} · {p.villaName}
        </span>
      </div>
      {p.reason && <p className="text-xs text-ink-3 mt-1">{p.reason}</p>}
      {p.text && <p className="text-sm mt-1 whitespace-pre-wrap break-words">{p.text}</p>}
    </li>
  );
}

const MESSAGE_STATUS: Record<string, string> = {
  scheduled: "Waiting to leave",
  pending: "Being sent",
  sent: "Sent",
  delivered: "Delivered",
  read: "Read by the guest",
  failed: "Not delivered",
  cancelled: "Cancelled before it left",
};

function outcome(h: AutomationHistoryRow, action: ActionType): { label: string; tone: "success" | "warning" | "danger" | "neutral" } {
  if (h.status === "skipped") return { label: "Skipped", tone: "warning" };
  if (h.status === "failed") return { label: "Failed", tone: "danger" };
  if (h.status === "pending") return { label: "Waiting", tone: "neutral" };
  if (h.messageStatus) return { label: MESSAGE_STATUS[h.messageStatus] ?? h.messageStatus, tone: h.messageStatus === "failed" ? "danger" : "success" };
  return { label: action === "create_task" ? "Task created" : action === "notify_team" ? "Team told" : "Done", tone: "success" };
}

export async function AutomationDetail({ rule: row }: { rule: GuestJourneyRule }) {
  const rule = toAutomationRule(row);
  const ctx = await getCurrentUserContext();
  if (!hasPermission(ctx, "guest_journey.read")) return <Forbidden title="No access" reason="Your role does not include guest automations." homeHref="/dashboard" homeLabel="Back to dashboard" />;
  const canWrite = hasPermission(ctx, "guest_journey.write");
  const archived = row.status === "archived";
  const [preview, history] = await Promise.all([
    archived ? Promise.resolve([]) : safeQuery<PreviewRow[] | null>("automations.preview", previewAutomation(rule), null, 15_000),
    safeQuery("automations.history", listAutomationHistory(rule.organizationId, rule.id), []),
  ]);
  return (
    <>
      <Header title={row.name} crumb={row.name}>
        <Badge tone={STATUS[row.status]?.tone ?? "neutral"}>{STATUS[row.status]?.label ?? row.status}</Badge>
        {canWrite && !archived && (
          <Link href={`${LIST}/${row.id}?edit=1`} className="btn btn-secondary min-h-11">
            Change
          </Link>
        )}
        {canWrite && row.status === "active" && <AutomationButton kind="pause" fields={{ id: row.id }} label="Pause" />}
        {hasPermission(ctx, "guest_journey.manage") && !archived && <AutomationButton kind="archive" fields={{ id: row.id }} label="Remove" />}
      </Header>
      <p className="text-sm text-ink-3 mb-4">
        {describeRule(row)}. Given up if more than {GRACE_HOURS[rule.action]} hours late.
        {rule.event === "guest_arrived" || rule.event === "guest_checked_out" ? " Works only when your team or self check-in records it." : ""}
      </p>

      {!archived && (
        <section className="mb-6">
          <h2 className="display text-[20px] font-normal mb-2">Preview · past 90 days and next 30 days</h2>
          <p className="text-xs text-ink-3 mb-3">
            Switching on acts only on what happens from that moment. Past lines show what the rule would have done; nothing is sent for them.
            Changing a rule or pausing it needs a new look here.
          </p>
          {preview === null ? (
            <p role="alert" className="card px-4 py-4 text-sm text-danger">
              The preview could not be loaded. Reload the page. The rule cannot be switched on without it.
            </p>
          ) : (
            <>
              {canWrite && row.status !== "active" && (
                <div className="mb-3">
                  <AutomationButton kind="activate" primary fields={{ id: row.id, version: row.updatedAt.toISOString() }} label="Switch on" />
                </div>
              )}
              {preview.length === 0 ? (
                <p className="card px-4 py-4 text-sm text-ink-3">
                  No booking in this window matches. {rule.event === "check_in" || rule.event === "check_out" ? "Check the conditions." : "This event is only known once it has happened."}
                </p>
              ) : (
                <>
                  <p className="text-xs text-ink-3 mb-2">{preview.length === 1 ? "1 booking" : `${preview.length} bookings`}</p>
                  <ul className="flex flex-col gap-2">
                    {preview.slice(0, 20).map((p) => (
                      <PreviewItem key={p.bookingId} p={p} />
                    ))}
                  </ul>
                  {preview.length > 20 && (
                    <details className="mt-2">
                      <summary className="cursor-pointer text-sm underline min-h-11 flex items-center">Show the other {preview.length - 20}</summary>
                      <ul className="flex flex-col gap-2">
                        {preview.slice(20).map((p) => (
                          <PreviewItem key={p.bookingId} p={p} />
                        ))}
                      </ul>
                    </details>
                  )}
                </>
              )}
            </>
          )}
        </section>
      )}

      <section>
        <h2 className="display text-[20px] font-normal mb-2">What it did</h2>
        {history.length === 0 ? (
          <p className="card px-4 py-4 text-sm text-ink-3">Nothing yet.</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {history.map((h) => {
              const o = outcome(h, rule.action);
              return (
                <li key={h.id} className="card px-4 py-2 flex flex-wrap items-center gap-2 text-sm">
                  <Badge tone={o.tone}>{o.label}</Badge>
                  <span className="tabular-nums">{bali(h.scheduledFor)}</span>
                  <Link href={`/dashboard/bookings/${h.bookingId}`} className="font-mono text-xs hover:text-terra inline-flex items-center min-h-11">
                    {h.bookingCode}
                  </Link>
                  {h.taskId && (
                    <Link href={`/dashboard/operations/tasks/${h.taskId}`} className="text-xs underline inline-flex items-center min-h-11">
                      {h.taskCode}
                    </Link>
                  )}
                  {h.threadId && (
                    <Link href={`/dashboard/inbox?status=all&c=thread:${h.threadId}`} className="text-xs underline inline-flex items-center min-h-11">
                      Conversation
                    </Link>
                  )}
                  {(h.reason ?? h.messageError) && <span className="text-xs text-ink-3 basis-full">{h.reason ?? h.messageError}</span>}
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </>
  );
}
