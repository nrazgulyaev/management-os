import { humanize } from "@/lib/display";

const THING: Record<string, string> = {
  owner_statements: "Owner statement", owner_statement: "Owner statement", payout_lines: "Owner payout", payout_line: "Owner payout", payout_batch: "Owner payouts",
  expense_lines: "Expense", management_fee_lines: "Our fee", revenue_lines: "Income", owner_stay_finance_links: "Owner's stay in finance", owner_stay_request: "Owner's stay", owner_stay_policy: "Rules for owners' stays",
  owner_booking_summary: "Bookings for owners", owner_revenue_source_monthly: "Income for owners", owner_visible_event: "Owner's calendar", owner_visible_events: "Owner's calendar",
  org_ai_agent_config: "AI assistant", villa_emergency_contact: "Phone in a villa guide", villa_guide_section: "Page of a villa guide", villa_neighborhood_place: "Place near a villa", villa_wifi_credential: "Wi-Fi of a villa",
  guest_ai_handoff: "Guest's question", guest_ai_handoff_reply: "Answer to a guest", guest_ai_handoff_reply_attachment: "Files from guests", guest_journey_rule: "Step for guests", guest_stay_access_token: "Guest link",
  turnover: "Cleaning between guests", operation_task: "Task", operation_tasks: "Task", maintenance_ticket: "Repair", maintenance_tickets: "Repair", villa_maintenance_plan: "Regular care", damage_report: "Damage",
  inventory_item: "Stock item", inventory_movement: "Stock", inventory_count: "Stock count", supplier: "Supplier", security_camera_device: "Camera", app_user: "Team member", user: "Team member", team_invitation: "Invitation to the team",
  direct_booking_request: "Booking request", channel_calendar_feed: "Calendar link", channel_calendar_event: "Stay from a calendar", villa_readiness: "State of a villa", villa_readiness_state: "State of a villa", ownership_share: "Share in a villa", workspace_tool: "Tool", job_lock: "Background job",
};
export const thing = (type: string) => THING[type] ?? String(humanize(type));

const DID: [RegExp, string][] = [
  [/un(?:archive|do)|take_back|restore|resume|reactivate/, "Brought back"],
  [/archive|\.end$|remove|delete|revoke|cancel|expire/, "Removed"],
  [/pause|disabled?$|dismiss|ignore|skipped/, "Turned off"],
  [/activate|enabled?$|grant/, "Turned on"],
  [/reject|declin/, "Refused"],
  [/approv|confirm|accept|agree/, "Agreed"],
  [/paid|\.pay$/, "Paid"],
  [/reply|sent|send|message/, "Sent"],
  [/resolve|complete|receive|\.post$|bridged|submit/, "Finished"],
  [/rebuild|refresh|generate|scan|sync|sweep|snapshot/, "Refreshed"],
  [/create|insert|\.add|issue|record|invite/, "Added"],
];
export const did = (action: string) => DID.find(([re]) => re.test(action))?.[1] ?? "Changed";

const PAGE: Record<string, string> = { booking: "bookings", villa: "villas", owner: "owners", project: "projects", guest: "guests", operation_task: "operations/tasks", maintenance_ticket: "operations/maintenance", document: "" };
export const pageOf = (type: string, id: string | null) => (id && PAGE[type] ? `/dashboard/${PAGE[type]}/${id}` : null);

const show = (v: unknown): string | null => (v === null || v === undefined || v === "" ? "nothing" : typeof v === "object" ? null : /^[0-9a-f]{8}-[0-9a-f]{4}-/.test(String(v)) ? null : String(humanize(String(v))).slice(0, 60));

/** What changed, in words: "Status: draft to sent". Ids and nested data are named but not spelled out. */
export function changes(before: unknown, after: unknown): string {
  const b = (before && typeof before === "object" ? before : {}) as Record<string, unknown>;
  const a = (after && typeof after === "object" ? after : {}) as Record<string, unknown>;
  if (!Object.keys(b).length || !Object.keys(a).length) return "";
  const keys = Object.keys(a).filter((k) => !/_at$|At$|(^|_)id$|Id$/.test(k) && JSON.stringify(a[k]) !== JSON.stringify(b[k]));
  return keys
    .slice(0, 3)
    .map((k) => {
      const [was, is] = [show(b[k]), show(a[k])];
      const name = String(humanize(k.replace(/([a-z])([A-Z])/g, "$1_$2").toLowerCase()));
      return was !== null && is !== null ? `${name}: ${was} to ${is}` : name;
    })
    .join(", ");
}
