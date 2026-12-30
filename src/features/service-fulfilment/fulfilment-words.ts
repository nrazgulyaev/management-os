import type { Said } from "@/features/operations/ops-words";
import { humanize } from "@/lib/display";
import { stayMoment } from "@/lib/stay-dates";

/** How jobs, suppliers and their bills read on screen: plain words instead of codes. */

const said =
  (map: Record<string, Said>) =>
  (code: string): Said =>
    map[code] ?? { label: String(humanize(code)), tone: "quiet" };

export const fulfilmentSaid = said({
  new: { label: "To give out", tone: "danger" },
  triage: { label: "To give out", tone: "danger" },
  awaiting_vendor: { label: "Waiting for the supplier", tone: "warn" },
  vendor_confirmed: { label: "Supplier agreed", tone: "ok" },
  guest_confirmed: { label: "Guest agreed", tone: "ok" },
  scheduled: { label: "Planned", tone: "ok" },
  in_progress: { label: "In work", tone: "ok" },
  completed: { label: "Done", tone: "quiet" },
  cancelled: { label: "Cancelled", tone: "quiet" },
  failed: { label: "Not done", tone: "danger" },
  no_show: { label: "Guest did not come", tone: "quiet" },
});

/** Give out, agree, do, done. */
export const JOB_STEPS = ["Give out", "Agree", "Do", "Done"];
const STEP: Record<string, number> = { new: 0, triage: 0, awaiting_vendor: 1, vendor_confirmed: 1, guest_confirmed: 1, scheduled: 2, in_progress: 2, completed: 3 };
export const jobStep = (status: string) => STEP[status] ?? 0;

export const TO_GIVE = ["new", "triage"];
export const AGREEING = ["awaiting_vendor"];
export const COMING = ["vendor_confirmed", "guest_confirmed", "scheduled", "in_progress"];

const SEES: Record<string, string> = {
  "Pending confirmation": "We are checking it",
  "Could not deliver": "We could not do it",
};
/** The state on the guest's own page, in its words there. */
export const guestSees = (label: string) => SEES[label] ?? label;

/** Where the sums of a finished job are. No record yet: they wait. */
export const accountsSaid = (status: string | null | undefined): Said =>
  said({
    none: { label: "Not in accounts", tone: "warn" },
    pending: { label: "Not in accounts", tone: "warn" },
    failed: { label: "Not in accounts", tone: "danger" },
    bridged: { label: "In accounts", tone: "ok" },
    skipped_no_amount: { label: "Nothing to add", tone: "quiet" },
    skipped_locked_period: { label: "Month closed", tone: "warn" },
    reversed: { label: "Taken back", tone: "quiet" },
  })(status ?? "none");

export const SUPPLIER_KINDS: Record<string, string> = {
  transport: "Transport",
  chef: "Chef",
  wellness: "Massage and wellness",
  laundry: "Laundry",
  rental: "Rental",
  activity: "Trips and classes",
  maintenance: "Repairs",
  other: "Other",
};
export const supplierKind = (code: string) => SUPPLIER_KINDS[code] ?? String(humanize(code));

export const CHANNELS: Record<string, string> = { whatsapp: "WhatsApp", phone: "Phone", email: "Email", in_app: "In the app", manual: "In person" };

export const supplierSaid = said({
  active: { label: "Works with us", tone: "ok" },
  paused: { label: "Paused", tone: "warn" },
  archived: { label: "Removed", tone: "quiet" },
});

export const billSaid = said({
  draft: { label: "Draft", tone: "quiet" },
  received: { label: "To check", tone: "warn" },
  approved: { label: "To pay", tone: "danger" },
  paid: { label: "Paid", tone: "ok" },
  rejected: { label: "Declined", tone: "quiet" },
  cancelled: { label: "Cancelled", tone: "quiet" },
});

export const ratingSaid = said({
  draft: { label: "Draft", tone: "quiet" },
  published: { label: "Counts", tone: "ok" },
  flagged: { label: "To look into", tone: "warn" },
  hidden: { label: "Hidden", tone: "quiet" },
});

const EVENTS: Record<string, string> = {
  created: "Job made",
  assigned: "Given out",
  scheduled: "Time planned",
  eta_updated: "Arrival time",
  triage: "Taken for a check",
  awaiting_vendor: "Waiting for the supplier",
  vendor_contacted: "Link for the supplier made",
  vendor_confirmed: "The supplier agreed",
  guest_confirmation_requested: "The guest is asked to agree",
  guest_confirmed: "The guest agreed",
  in_progress: "Work started",
  started: "Work started",
  completed: "Done",
  cancelled: "Cancelled",
  failed: "Not done",
  no_show: "The guest did not come",
  invoice_received: "Bill received",
  rating_received: "The guest rated it",
};

/** One line of the history. The stored titles hold codes and times in UTC. */
export function jobEventSaid(e: { eventType: string; title: string; metadataJson?: unknown }): string {
  if (e.eventType === "finance_bridged") {
    const outcome = e.title.split(": ")[1] ?? "";
    return outcome === "bridged" ? "Added to the accounts" : outcome === "reversed" ? "Taken back from the accounts" : `Accounts: ${accountsSaid(outcome).label.toLowerCase()}`;
  }
  const at = e.title.match(/\d{4}-\d{2}-\d{2}T[\d:.]+Z/)?.[0];
  if (at) return `${EVENTS[e.eventType] ?? "Time"}: ${stayMoment(at)}`;
  if (e.eventType === "assigned") {
    const name = e.title.match(/^Vendor assigned: (.+)$/)?.[1];
    return name ? `Given to ${name}` : "Given to a colleague";
  }
  if (e.eventType === "failed" && e.title === "Vendor declined") return "The supplier refused";
  const stars = e.title.match(/^Rating: (\d)/)?.[1];
  if (stars) return `The guest gave ${stars} of 5`;
  return EVENTS[e.eventType] ?? String(humanize(e.eventType));
}

/** The value a time field needs, in Bali time. */
export function baliField(at: Date | string | null | undefined): string {
  return at ? new Date(new Date(at).getTime() + 8 * 3600_000).toISOString().slice(0, 16) : "";
}
