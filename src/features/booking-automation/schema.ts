import { z } from "zod";

export const TASK_KINDS = {
  housekeeping: "Cleaning",
  inspection: "Check of the villa",
  maintenance: "Repair or care",
  concierge: "Guest service",
  procurement: "Purchase",
  admin: "Office",
} as const;
export type TaskKind = keyof typeof TASK_KINDS;

const UNIT_MINUTES = { minutes: 1, hours: 60, days: 1440 } as const;
export type OffsetUnit = keyof typeof UNIT_MINUTES;
const MAX_DAYS = 30;

/** What the form of a rule sends. `place`: "" = all villas, "p:<id>" = a project, "v:<id>" = one villa. */
export const taskRuleFormSchema = z
  .object({
    id: z.string().uuid().optional(),
    name: z.string().trim().min(2, "Give the task a name.").max(120).regex(/^[^{}]*$/, "Leave out the { } signs."),
    kind: z.enum(Object.keys(TASK_KINDS) as [TaskKind, ...TaskKind[]]),
    anchor: z.enum(["check-in", "check-out"]),
    side: z.enum(["before", "after"]),
    amount: z.string().trim().regex(/^\d{1,5}$/, "Write the time as a whole number.").transform(Number),
    unit: z.enum(["minutes", "hours", "days"]),
    priority: z.enum(["low", "normal", "high", "urgent"]),
    place: z.string().regex(/^([pv]:[0-9a-f-]{36})?$/i, "Pick the villas again."),
    checklistKey: z.string().max(80),
    assignedTo: z.string().uuid().or(z.literal("")),
  })
  .superRefine((v, ctx) => {
    const fail = (message: string) => ctx.addIssue({ code: "custom", message });
    if (v.amount * UNIT_MINUTES[v.unit] > MAX_DAYS * 1440) fail(`Choose at most ${MAX_DAYS} days.`);
    if (v.kind === "housekeeping" && v.anchor === "check-out" && v.side === "before" && v.amount > 0)
      fail("The guest is still in the villa before the check-out. For a cleaning during the stay, count from the check-in.");
  });
export type TaskRuleForm = z.input<typeof taskRuleFormSchema>;

export const offsetMinutes = (v: { side: "before" | "after"; amount: number; unit: OffsetUnit }): number =>
  (v.side === "before" ? -1 : 1) * v.amount * UNIT_MINUTES[v.unit] || 0;

/** The other way round, in the largest unit that divides the time. */
export function offsetParts(minutes: number): { side: "before" | "after"; amount: string; unit: OffsetUnit } {
  const m = Math.abs(minutes);
  const unit = m > 0 && m % 1440 === 0 ? "days" : m % 60 === 0 ? "hours" : "minutes";
  return { side: minutes < 0 ? "before" : "after", amount: String(m / UNIT_MINUTES[unit]), unit };
}

export const taskTitle = (name: string, anchor: "check-in" | "check-out") => `${name} · {villa} · ${anchor === "check-in" ? "{checkin_date}" : "{checkout_date}"}`;

export const automationRuleIdSchema = z.object({ id: z.string().uuid() });
export const bookingIdSchema = z.object({ bookingId: z.string().uuid() });

/**
 * Default rules seeded at first run when the table is empty. Mirrored in
 * `createDefaultBookingAutomationRulesIfMissing()`.
 */
export const DEFAULT_RULES = [
  {
    ruleName: "Checkout cleaning",
    triggerEvent: "booking_created" as const,
    taskCategory: "housekeeping" as const,
    taskTypeKey: "turnover_clean",
    checklistTemplateKey: "tpl_checkout_clean",
    titleTemplate: "Checkout cleaning · {villa} · {checkout_date}",
    dueOffsetMinutes: 60, // checkout + 60 min
    priority: "normal" as const,
    /** offset is applied relative to:
     *  - checkout_due trigger or booking_created → relative to checkOut
     *  - checkin_due trigger → relative to checkIn
     */
    anchor: "checkout" as const,
  },
  {
    ruleName: "Arrival inspection",
    triggerEvent: "booking_created" as const,
    taskCategory: "inspection" as const,
    taskTypeKey: "arrival_inspection",
    checklistTemplateKey: "tpl_arrival_inspection",
    titleTemplate: "Arrival inspection · {villa} · {checkin_date}",
    dueOffsetMinutes: -180, // checkin - 180 min
    priority: "high" as const,
    anchor: "checkin" as const,
  },
];
