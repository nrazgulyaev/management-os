import Link from "next/link";
import { StateDot, WorkCard, WorkHead, type Tone } from "@/components/dashboard/work-page";
import { Forbidden } from "@/components/ui/state";
import { ToolSwitch } from "@/components/calendar/tool-switch";
import { getCurrentUserContext, hasPermission } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { listStaff } from "@/features/inbox/inbox-queries";
import { ruleTime } from "@/components/integrations/words";
import { ruleAnchor } from "@/features/booking-automation/due";
import { listBookingAutomationRules } from "@/features/booking-automation/services";
import { previewAutomation, toAutomationRule, type PreviewRow } from "@/features/guest-journey/runner";
import { listAutomationHistory, listBuilderOptions, listGuestJourneyRules, type AutomationHistoryRow } from "@/features/guest-journey/services";
import { describeDelay, EVENT_LABEL, GRACE_HOURS, type ActionType } from "@/features/guest-journey/rules-pure";
import { RECIPES } from "@/features/guest-journey/schema";
import type { GuestJourneyRule } from "@/lib/db/schema/guest-journey";
import { safeQuery } from "@/lib/development/safe-query";
import { AutomationButton } from "./automation-buttons";
import { AutomationBuilder } from "./automation-builder";
import { HOME, JourneyHead } from "./journey-parts";
import { OfferRuleButton } from "./rule-forms";
import { RULE_STATE, stateOf, whenSaid, whySaid } from "./words";

/** The automation screens, shown when the company has switched automations on. */

const LIST = "/dashboard/guest-journey/rules";
const ACTION_LABEL: Record<ActionType, string> = { send_message: "Message to guest", create_task: "Task", notify_team: "Tell the team" };
const bali = (d: Date | null) =>
  d ? d.toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Makassar" }) : "—";

function Crumbs({ here }: { here: string }) {
  return (
    <nav className="case-crumb" aria-label="Where you are">
      <Link href="/dashboard/guest-journey">Guest journey</Link>
      <Link href={LIST}>Automations</Link>
      <span>{here}</span>
    </nav>
  );
}

function Row({ name, href, detail, status, extra }: { name: string; href?: string; detail: string; status: string; extra?: React.ReactNode }) {
  const s = stateOf(RULE_STATE, status);
  return (
    <li>
      <div className="who">{href ? <Link href={href}>{name}</Link> : <b>{name}</b>}</div>
      <div className="reach">
        <span>{detail}</span>
      </div>
      <StateDot tone={s.tone}>{s.label}</StateDot>
      {extra && <div className="menu">{extra}</div>}
    </li>
  );
}

const describeRule = (r: GuestJourneyRule) => {
  const rule = toAutomationRule(r);
  return `${ACTION_LABEL[rule.action]}. ${EVENT_LABEL[rule.event]}, ${describeDelay(rule.event, rule.delay)}`;
};

export async function AutomationList() {
  const ctx = await getCurrentUserContext();
  const canWrite = hasPermission(ctx, "guest_journey.write");
  const [rules, taskRules, options] = await Promise.all([
    safeQuery("automations.rules", listGuestJourneyRules(), []),
    safeQuery("automations.taskRules", listBookingAutomationRules(), []),
    requireOrgId().then(listBuilderOptions),
  ]);
  const live = rules.filter((r) => r.status !== "archived");
  const have = new Set(live.map((r) => (r.payloadJson as { recipe?: string } | null)?.recipe));
  return (
    <div className="work">
      <JourneyHead
        on="/rules"
        title="Automations"
        lead="Something happens, we wait as long as you say, then act. Checked every 15 minutes, in Bali time."
        actions={
          <>
            {hasPermission(ctx, "channels.write") && <ToolSwitch tool="automations" on={false} label="Switch automations off" />}
            {canWrite && <OfferRuleButton villas={options.villas.map((v) => ({ id: v.id, label: v.name }))} channels={options.channels} className="btn" />}
            {canWrite && (
              <Link href={`${LIST}/new`} className="btn btn-primary">
                New automation
              </Link>
            )}
          </>
        }
      />
      <WorkCard title="Your automations" count={live.length + taskRules.length}>
        {live.length + taskRules.length === 0 ? (
          <p className="case-none">Nothing here yet. Add a ready one below or make your own.</p>
        ) : (
          <ul className="stays suppliers">
            {live.map((r) => (
              <Row
                key={r.id}
                name={r.name}
                href={`${LIST}/${r.id}`}
                detail={r.actionType === "suggestion" ? `Offer on the stay page. ${whenSaid(r.triggerAnchor, r.offsetMinutes)}` : describeRule(r)}
                status={r.status}
              />
            ))}
            {taskRules.map((r) => (
              <Row
                key={r.id}
                name={r.ruleName}
                href="/dashboard/integrations/automation"
                detail={`Task. ${ruleTime({ ...r, anchor: ruleAnchor(r) })}${r.villaCode ? `, ${r.villaCode}` : ""}`}
                status={r.status}
                extra={
                  hasPermission(ctx, "automation.write") && r.own ? (
                    <AutomationButton kind="taskRule" fields={{ id: r.id, on: String(r.status !== "active") }} label={r.status === "active" ? "Pause" : "Switch on"} />
                  ) : null
                }
              />
            ))}
          </ul>
        )}
      </WorkCard>
      {canWrite && (
        <WorkCard title="Ready ones" note="Each is added as a draft. Read it and look at the preview before you switch it on.">
          <ul className="guide-pages">
            {RECIPES.map((r) => (
              <li key={r.key}>
                <h3>{r.name}</h3>
                <div className="text">
                  <p>{r.hint}</p>
                </div>
                <footer>
                  <span>{have.has(r.key) ? "Already in your list" : ACTION_LABEL[r.action]}</span>
                  {!have.has(r.key) && <AutomationButton kind="recipe" fields={{ recipe: r.key }} label="Add as a draft" />}
                </footer>
              </li>
            ))}
          </ul>
        </WorkCard>
      )}
    </div>
  );
}

export async function AutomationBuilderPage({ organizationId, rule }: { organizationId: string; rule?: GuestJourneyRule }) {
  const [options, staff] = await Promise.all([listBuilderOptions(organizationId), safeQuery("automations.staff", listStaff(organizationId), [])]);
  return (
    <div className="work case-page">
      <WorkHead crumb={{ href: `${HOME}/rules`, label: "Automations" }} title={rule ? "Change the automation" : "New automation"} lead="It is saved as a draft. Nothing is sent until you switch it on from the preview." />
      <AutomationBuilder options={{ ...options, staff }} value={rule ? { ...toAutomationRule(rule), name: rule.name } : undefined} />
    </div>
  );
}

function PreviewItem({ p }: { p: PreviewRow }) {
  const skip = p.result === "skip";
  return (
    <li>
      <div className="who">
        <Link href={`/dashboard/bookings/${p.bookingId}`}>{p.guestName ?? "Guest without a name"}</Link>
        <small>
          {p.villaName}, {p.bookingCode}
        </small>
      </div>
      <div className="reach">
        <span>{p.text || p.reason || ""}</span>
        {p.text && p.reason && <span>{p.reason}</span>}
      </div>
      <StateDot tone={skip ? "warn" : p.when === "will" ? "ok" : "quiet"}>{skip ? (p.when === "will" ? "Will be skipped" : "Would be skipped") : p.when === "will" ? "Will happen" : "Past, nothing is sent"}</StateDot>
      <span className="menu at">{bali(p.due)}</span>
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

function outcome(h: AutomationHistoryRow, action: ActionType): { label: string; tone: Tone } {
  if (h.status === "skipped") return { label: "Skipped", tone: "warn" };
  if (h.status === "failed") return { label: "Failed", tone: "danger" };
  if (h.status === "pending") return { label: "Waiting", tone: "quiet" };
  if (h.messageStatus) return { label: MESSAGE_STATUS[h.messageStatus] ?? h.messageStatus, tone: h.messageStatus === "failed" ? "danger" : "ok" };
  return { label: action === "create_task" ? "Task created" : action === "notify_team" ? "Team told" : "Done", tone: "ok" };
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
  const state = stateOf(RULE_STATE, row.status);
  return (
    <div className="work case-page">
      <Crumbs here={row.name} />
      <section className="case">
        <div className="body">
          <div className="top">
            <div>
              <h1>{row.name}</h1>
              <p>
                <StateDot tone={state.tone}>{state.label}</StateDot>
              </p>
            </div>
          </div>
          <dl className="case-facts">
            <div>
              <dt>When</dt>
              <dd>{EVENT_LABEL[rule.event]}</dd>
            </div>
            <div>
              <dt>We wait</dt>
              <dd>{describeDelay(rule.event, rule.delay)}</dd>
            </div>
            <div>
              <dt>Then</dt>
              <dd>{ACTION_LABEL[rule.action]}</dd>
            </div>
            <div>
              <dt>Too late after</dt>
              <dd>{GRACE_HOURS[rule.action]} hours</dd>
            </div>
          </dl>
          {(rule.event === "guest_arrived" || rule.event === "guest_checked_out") && <p className="case-none">Works only when your team or self check-in marks it.</p>}
          {!archived && (
            <div className="acts">
              {canWrite && row.status !== "active" && preview !== null && <AutomationButton kind="activate" primary fields={{ id: row.id, version: row.updatedAt.toISOString() }} label="Switch on" />}
              {canWrite && (
                <Link href={`${LIST}/${row.id}?edit=1`} className="btn">
                  Change
                </Link>
              )}
              {canWrite && row.status === "active" && <AutomationButton kind="pause" fields={{ id: row.id }} label="Pause" />}
              {hasPermission(ctx, "guest_journey.manage") && <AutomationButton kind="archive" fields={{ id: row.id }} label="Remove" />}
            </div>
          )}
        </div>
      </section>

      {!archived && (
        <WorkCard title="Preview" count={preview?.length} note="The past 90 days and the next 30. Nothing is sent for the past. After a change or a pause, look here again before you switch it on.">
          {preview === null ? (
            <p role="alert" className="fin-problem">
              The preview could not be loaded. Reload the page. The automation cannot be switched on without it.
            </p>
          ) : preview.length === 0 ? (
            <p className="case-none">
              No booking in these days fits. {rule.event === "check_in" || rule.event === "check_out" ? "Check the conditions." : "This event is known only once it has happened."}
            </p>
          ) : (
            <>
              <ul className="stays suppliers preview">
                {preview.slice(0, 20).map((p) => (
                  <PreviewItem key={p.bookingId} p={p} />
                ))}
              </ul>
              {preview.length > 20 && (
                <details className="more-rows">
                  <summary>Show the other {preview.length - 20}</summary>
                  <ul className="stays suppliers preview">
                    {preview.slice(20).map((p) => (
                      <PreviewItem key={p.bookingId} p={p} />
                    ))}
                  </ul>
                </details>
              )}
            </>
          )}
        </WorkCard>
      )}

      <WorkCard title="What it did" count={history.length}>
        {history.length === 0 ? (
          <p className="case-none">Nothing yet.</p>
        ) : (
          <ul className="stays suppliers preview">
            {history.map((h) => {
              const o = outcome(h, rule.action);
              return (
                <li key={h.id}>
                  <div className="who">
                    <Link href={`/dashboard/bookings/${h.bookingId}`}>{h.bookingCode}</Link>
                  </div>
                  <div className="reach">
                    {h.taskId && <Link href={`/dashboard/operations/tasks/${h.taskId}`}>{h.taskCode}</Link>}
                    {h.threadId && <Link href={`/dashboard/inbox?status=all&c=thread:${h.threadId}`}>Conversation</Link>}
                    {(h.reason ?? h.messageError) && <span>{whySaid(h.reason ?? h.messageError)}</span>}
                  </div>
                  <StateDot tone={o.tone}>{o.label}</StateDot>
                  <span className="menu at">{bali(h.scheduledFor)}</span>
                </li>
              );
            })}
          </ul>
        )}
      </WorkCard>
    </div>
  );
}
