import { z } from "zod";
import { PAYERS, type Charge } from "./payer-pure";
import { formBool } from "@/lib/forms/form-bool-pure";
import {
  STAFF_ALLOCATION_SCOPES,
  STAFF_COMP_MODES,
  PTKP_STATUSES,
  THR_HOLIDAYS,
} from "@/lib/db/schema/payroll";

const currency = z.string().length(3).toUpperCase();
const optionalUuid = z.string().uuid().optional().or(z.literal(""));
/** Optional YYYY-MM-DD date field: blank → undefined. */
const optionalDate = z
  .string()
  .optional()
  .transform((v) => (v && v.trim() !== "" ? v.trim() : undefined))
  .pipe(z.string().date().optional());

/**
 * One assignment target: a villa OR a project, plus a per_villa fan-out weight.
 * Submitted as JSON in the `assignments` form field (the multi-target editor is
 * a client component that serialises its rows into one hidden input).
 */
export const assignmentInputSchema = z
  .object({
    villaId: z.string().uuid().nullish(),
    projectId: z.string().uuid().nullish(),
    weight: z.coerce.number().positive().max(1000).default(1),
  })
  .refine((a) => Boolean(a.villaId) !== Boolean(a.projectId), {
    message: "Each assignment must target exactly one villa OR one project.",
  });

export type AssignmentInput = z.infer<typeof assignmentInputSchema>;

/** Parse the `assignments` hidden field (JSON array). Empty/blank → []. */
const assignmentsField = z
  .string()
  .optional()
  .transform((raw, ctx) => {
    if (!raw || raw.trim() === "" || raw.trim() === "[]") return [] as AssignmentInput[];
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Assignments are malformed." });
      return z.NEVER;
    }
    const result = z.array(assignmentInputSchema).max(200).safeParse(parsed);
    if (!result.success) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Assignments are invalid." });
      return z.NEVER;
    }
    return result.data;
  });

/** The complexes ticked in the form, as JSON. */
const chargesField = z
  .string()
  .default("[]")
  .transform((raw, ctx): Charge[] => {
    try {
      return z.array(z.object({ projectId: z.string().uuid(), percent: z.number().min(0).max(100) })).max(50).parse(JSON.parse(raw || "[]"));
    } catch {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Check the part each complex pays." });
      return z.NEVER;
    }
  });

export const createStaffSchema = z.object({
  fullName: z.string().min(2).max(160),
  roleLabel: z.string().min(2).max(80),
  compMode: z.enum(STAFF_COMP_MODES).default("salaried"),
  payer: z.enum(PAYERS),
  charges: chargesField,
  // monthly_rate_minor used by salaried; per_villa_rate_minor by per_villa_fixed.
  // Both coerced from the same money widget; only the relevant one is required
  // (enforced in the action against compMode). Default 0 keeps NOT NULL happy.
  monthlyRateMinor: z.coerce.bigint().nonnegative().default(0n),
  perVillaRateMinor: z.coerce.bigint().nonnegative().optional(),
  currency: currency.default("IDR"),
  allocationScope: z.enum(STAFF_ALLOCATION_SCOPES).default("company"),
  villaId: optionalUuid,
  projectId: optionalUuid,
  assignments: assignmentsField,
  // Effective-dating (migration 0172). Both blank → always active (legacy).
  hiredOn: optionalDate,
  endedOn: optionalDate,
  rateEffectiveFrom: optionalDate,
  // Indonesian statutory opt-in (only meaningful for salaried + org-enabled).
  statutoryEnabled: formBool(false),
  ptkpStatus: z.preprocess(
    (v) => (typeof v === "string" && v.trim() !== "" ? v.trim() : undefined),
    z.enum(PTKP_STATUSES).optional(),
  ),
  noNpwp: formBool(false),
  bpjsHealth: formBool(false),
  bpjsWork: formBool(false),
  bpjsPension: formBool(false),
  thrHoliday: z.preprocess((v) => (v === "" ? undefined : v), z.enum(THR_HOLIDAYS).optional()),
  notes: z.string().max(2000).optional().or(z.literal("")),
});

export const updateStaffSchema = createStaffSchema.extend({
  id: z.string().uuid(),
  active: formBool(true),
});

export const setStaffActiveSchema = z.object({
  id: z.string().uuid(),
  active: formBool(false),
});

/** Names a pay sheet: a month ("2027-03") or a holiday whose THR is being paid. */
export const sheetRefSchema = z.union([
  z.object({ kind: z.literal("salary"), month: z.string().regex(/^20\d{2}-(0[1-9]|1[0-2])$/) }),
  z.object({ kind: z.literal("thr"), holiday: z.enum(THR_HOLIDAYS) }),
]);
export type SheetRef = z.infer<typeof sheetRefSchema>;

/** A percent rate (0..100) with up to 4 decimals, coerced from the form. */
const pct = z.coerce.number().min(0).max(100);
/** A bigint minor-unit cap, coerced from the money widget. */
const capMinor = z.coerce.bigint().nonnegative();

/**
 * Org-level BPJS / PPh21 settings editor. All fields editable defaults; the
 * researched 2026 figures pre-fill the form. Upserted (one row per org).
 */
export const orgPayrollSettingsSchema = z.object({
  statutoryEnabled: formBool(false),
  jhtEmployerPct: pct.default(3.7),
  jhtEmployeePct: pct.default(2),
  jkkEmployerPct: pct.default(0.24),
  jkmEmployerPct: pct.default(0.3),
  jpEmployerPct: pct.default(2),
  jpEmployeePct: pct.default(1),
  jpCapMinor: capMinor.default(1108630000n),
  kesehatanEmployerPct: pct.default(4),
  kesehatanEmployeePct: pct.default(1),
  kesehatanCapMinor: capMinor.default(1200000000n),
  kesehatanFloorMinor: capMinor.default(0n),
  pph21Enabled: formBool(false),
  noNpwpSurchargePct: pct.default(20),
  currency: currency.default("IDR"),
});

export type CreateStaffInput = z.infer<typeof createStaffSchema>;
export type OrgPayrollSettingsInput = z.infer<typeof orgPayrollSettingsSchema>;
