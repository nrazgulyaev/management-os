import { z } from "zod";
import {
  AUTOMATION_EVENTS,
  givesAccess,
  isDatedEvent,
  unknownPlaceholders,
  type ActionConfig,
  type ActionType,
  type AutomationEvent,
  type Conditions,
  type Delay,
} from "./rules-pure";

const journeyStageEnum = z.enum([
  "pre_arrival",
  "arrival_day",
  "in_stay",
  "pre_checkout",
  "checkout_day",
  "post_stay",
]);

const triggerAnchorEnum = z.enum([
  "booking_created",
  "check_in",
  "check_out",
  "stay_token_issued",
  "guest_arrived",
  "guest_checked_out",
]);

const channelEnum = z.enum(["in_app", "email", "sms", "whatsapp", "none"]);
const priorityEnum = z.enum(["low", "normal", "high", "urgent"]);
const statusEnum = z.enum(["active", "paused", "archived"]);

const suggestionTypeEnum = z.enum([
  "airport_transfer",
  "breakfast",
  "private_chef",
  "massage",
  "driver",
  "restaurant",
  "late_checkout",
  "review_request",
  "guide",
  "concierge",
  "info",
]);

export const createGuestJourneyRuleSchema = z.object({
  ruleKey: z
    .string()
    .trim()
    .min(2)
    .max(80)
    .regex(/^[a-z0-9_.-]+$/i, "Letters / digits / _ . - only"),
  name: z.string().trim().min(2).max(120),
  description: z.string().trim().max(1000).optional(),
  journeyStage: journeyStageEnum,
  triggerAnchor: triggerAnchorEnum,
  offsetMinutes: z.coerce.number().int().min(-100000).max(100000),
  channel: channelEnum.default("in_app"),
  templateKey: z.string().trim().max(120).optional(),
  suggestionType: suggestionTypeEnum.optional(),
  serviceId: z.string().uuid().optional(),
  villaId: z.string().uuid().optional(),
  projectId: z.string().uuid().optional(),
  appliesToChannel: z.string().trim().max(40).optional(),
  priority: priorityEnum.default("normal"),
});

export const journeyRuleIdSchema = z.object({ id: z.string().uuid() });

/**
 * Edit an existing rule. Every editable field is optional so an UPDATE only
 * touches the keys the form actually submitted — omitted keys keep their stored
 * value (partial update, no column-wipe). `ruleKey` and `status` are NOT
 * editable here: ruleKey is the engine's stable dedupe handle and status flows
 * through the pause/resume/archive lifecycle actions.
 */
export const updateGuestJourneyRuleSchema = z.object({
  id: z.string().uuid(),
  name: z.string().trim().min(2).max(120).optional(),
  description: z.string().trim().max(1000).optional(),
  journeyStage: journeyStageEnum.optional(),
  triggerAnchor: triggerAnchorEnum.optional(),
  offsetMinutes: z.coerce.number().int().min(-100000).max(100000).optional(),
  channel: channelEnum.optional(),
  templateKey: z.string().trim().max(120).optional(),
  suggestionType: suggestionTypeEnum.optional(),
  appliesToChannel: z.string().trim().max(40).optional(),
  priority: priorityEnum.optional(),
});

export const runJourneyRuleSchema = z.object({
  bookingId: z.string().uuid(),
  ruleId: z.string().uuid(),
});

export const generateSuggestionsSchema = z.object({
  bookingId: z.string().uuid(),
});

export const suggestionIdSchema = z.object({ id: z.string().uuid() });

/**
 * Guest-side dismiss/click of a journey suggestion. The raw stay token
 * is the ONLY auth a guest holds (these actions run with no operator
 * session / no requireOrgId), so it MUST be submitted alongside the
 * suggestion id and verified server-side to own that suggestion.
 */
export const guestSuggestionActionSchema = z.object({
  id: z.string().uuid(),
  token: z.string().min(16),
});

export const updateRuleStatusSchema = z.object({
  id: z.string().uuid(),
  status: statusEnum,
});

export const rebuildOwnerEventsSchema = z.object({
  ownerId: z.string().uuid().optional(),
  villaId: z.string().uuid().optional(),
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});

export const ownerCalendarPreferencesUpdateSchema = z.object({
  ownerId: z.string().uuid(),
  defaultCurrency: z.string().min(3).max(8).optional(),
  showGuestNames: z.coerce.boolean().optional(),
  showGuestCountry: z.coerce.boolean().optional(),
  showChannelLabels: z.coerce.boolean().optional(),
  showMaintenanceDetails: z.coerce.boolean().optional(),
  calendarDensity: z.enum(["compact", "comfortable", "detailed"]).optional(),
});

export type CreateGuestJourneyRuleInput = z.infer<
  typeof createGuestJourneyRuleSchema
>;

// ---------------------------------------------------------------------------
// Automations
// ---------------------------------------------------------------------------

const count = (max: number) => z.coerce.number().int().min(0).max(max);
const optionalCount = z.preprocess((v) => (v === "" || v === null ? undefined : v), z.coerce.number().int().min(1).max(365).optional());

export const automationFormSchema = z
  .object({
    id: z.string().uuid().optional(),
    name: z.string().trim().min(2, "Give the automation a name.").max(120),
    event: z.enum(AUTOMATION_EVENTS),
    delayMode: z.enum(["offset", "clock"]),
    direction: z.enum(["before", "after"]),
    value: count(60 * 24 * 60).default(0),
    unit: z.enum(["minutes", "hours", "days"]).default("hours"),
    time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use a time like 10:00.").default("10:00"),
    villaIds: z.array(z.string().uuid()).max(500),
    channels: z.array(z.string().max(60)).max(40),
    languages: z.array(z.string().max(40)).max(40),
    minNights: optionalCount,
    maxNights: optionalCount,
    guest: z.enum(["any", "new", "returning", "vip"]).default("any"),
    action: z.enum(["send_message", "create_task", "notify_team"]),
    templateId: z.string().uuid().optional(),
    text: z.string().trim().max(2000).default(""),
    asks: z.enum(["arrival", "departure"]).optional(),
    title: z.string().trim().max(200).default(""),
    body: z.string().trim().max(1000).default(""),
    category: z.enum(["housekeeping", "maintenance", "inspection", "guest_request", "admin"]).default("housekeeping"),
    priority: z.enum(["low", "normal", "high", "urgent"]).default("normal"),
    assigneeId: z.string().uuid().optional(),
  })
  .superRefine((v, ctx) => {
    const fail = (message: string) => ctx.addIssue({ code: "custom", message });
    if (v.direction === "before" && !isDatedEvent(v.event) && v.value > 0)
      fail("Only check-in and check-out are known in advance. Choose “after” for this event.");
    const days = v.delayMode === "clock" ? v.value : (v.value * { minutes: 1, hours: 60, days: 1440 }[v.unit]) / 1440;
    if (days > 60) fail("Choose at most 60 days.");
    if (v.action === "send_message" && !v.templateId && !v.text) fail("Write the message or choose a template.");
    if (v.action !== "send_message" && !v.title) fail("Give it a title.");
    if (v.minNights && v.maxNights && v.minNights > v.maxNights) fail("The fewest nights is larger than the most.");
    const texts = [v.text, v.title, v.body].join("\n");
    const unknown = unknownPlaceholders(texts);
    if (unknown.length) fail(`We cannot fill in ${unknown.map((u) => `{${u}}`).join(", ")}. Use the words listed under the text.`);
    if (v.action === "send_message" && givesAccess(texts)) fail("Codes and passwords are never sent automatically. Remove them from the text.");
  });

export type AutomationForm = z.infer<typeof automationFormSchema>;

export interface Recipe {
  key: string;
  name: string;
  hint: string;
  event: AutomationEvent;
  delay: Delay;
  action: ActionType;
  config: ActionConfig;
  conditions?: Conditions;
}

export const RECIPES: readonly Recipe[] = [
  {
    key: "welcome",
    name: "Welcome after booking",
    hint: "A thank-you as soon as a booking arrives.",
    event: "booking_created",
    delay: { kind: "offset", minutes: 10 },
    action: "send_message",
    config: { text: "Hello {guest_first_name}, thank you for booking {villa_name} from {check_in_date} to {check_out_date}. Write to us here if you have any questions." },
  },
  {
    key: "arrival_info",
    name: "Arrival information",
    hint: "The day before check-in at 10:00.",
    event: "check_in",
    delay: { kind: "clock", days: -1, time: "10:00" },
    action: "send_message",
    config: { text: "Hello {guest_first_name}, we look forward to seeing you tomorrow. Check-in at {villa_name} is from {check_in_time}. Map: {map_link}" },
  },
  {
    key: "ask_arrival",
    name: "Ask for the arrival time",
    hint: "Two days before check-in at 10:00, in the guest's language. Not sent if the time is known. The answer appears next to the booking.",
    event: "check_in",
    delay: { kind: "clock", days: -2, time: "10:00" },
    action: "send_message",
    config: {
      asks: "arrival",
      text: "Hello {guest_first_name}, we are getting {villa_name} ready for you. What time do you expect to reach the villa on {check_in_date}? Check-in is from {check_in_time}.",
    },
  },
  {
    key: "ask_departure",
    name: "Ask for the departure time and a car",
    hint: "The day before check-out at 16:00, in the guest's language. Not sent if the time is known. The time appears next to the booking, and a car or anything else the guest orders becomes a request for your concierge.",
    event: "check_out",
    delay: { kind: "clock", days: -1, time: "16:00" },
    action: "send_message",
    config: {
      asks: "departure",
      text: "Hello {guest_first_name}, what time do you plan to leave {villa_name} on {check_out_date}? Check-out is by {check_out_time}. Would you like us to arrange a car to the airport, or anything else before you go?",
    },
  },
  {
    key: "first_day",
    name: "How is everything",
    hint: "The day after check-in at 11:00, for stays of two nights or more.",
    event: "check_in",
    delay: { kind: "clock", days: 1, time: "11:00" },
    action: "send_message",
    config: { text: "Good morning {guest_first_name}. Is everything comfortable at {villa_name}? Tell us if anything is missing." },
    conditions: { minNights: 2 },
  },
  {
    key: "checkout_reminder",
    name: "Check-out reminder",
    hint: "The evening before check-out at 18:00.",
    event: "check_out",
    delay: { kind: "clock", days: -1, time: "18:00" },
    action: "send_message",
    config: { text: "Hello {guest_first_name}, a reminder that check-out tomorrow is by {check_out_time}. Do you need a driver or a later check-out?" },
  },
  {
    key: "thank_you",
    name: "Thank you and review request",
    hint: "Three hours after check-out time.",
    event: "check_out",
    delay: { kind: "offset", minutes: 180 },
    action: "send_message",
    config: { text: "Thank you for staying at {villa_name}, {guest_first_name}. If you enjoyed it, a short review would help us very much." },
  },
  {
    key: "checkout_cleaning",
    name: "Cleaning task at check-out",
    hint: "A cleaning task at check-out time, unless one is already planned.",
    event: "check_out",
    delay: { kind: "offset", minutes: 0 },
    action: "create_task",
    config: { title: "Check-out cleaning · {villa_name}", category: "housekeeping", priority: "normal" },
  },
];

export const journeyStageFor = (event: AutomationEvent, delay: Delay) => {
  const before = delay.kind === "offset" ? delay.minutes < 0 : delay.days < 0;
  if (event === "check_in") return before ? "pre_arrival" : "arrival_day";
  if (event === "check_out") return before ? "pre_checkout" : "checkout_day";
  if (event === "guest_arrived") return "in_stay";
  if (event === "booking_created" || event === "booking_cancelled") return "pre_arrival";
  return "post_stay";
};
