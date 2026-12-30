"use server";

import { createHash } from "node:crypto";
import { revalidatePath } from "next/cache";
import { and, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { requireDb } from "@/lib/db/client";
import { expenseLines, statementPeriods } from "@/lib/db/schema/finance";
import { expenseSheets } from "@/lib/db/schema/owner-taxes";
import { recordAuditEvent } from "@/features/audit/services";
import { requirePermission } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { BEARER_KEYS, bearerColumns } from "./expense-types";
import { fetchGoogleSheet } from "./google-sheet";
import { poolOn } from "@/features/villa-pools/pure";
import { listPools, memberships } from "@/features/villa-pools/queries";
import { sheetProjects, sheetVillas } from "./queries";
import { SHEET_LIMITS, parseSheetLink, planSheet, type SheetFieldColumns, type SheetSettings } from "./sheet-pure";

type Fail = { ok: false; error: string };
const no = (error: string): Fail => ({ ok: false, error });

async function actor() {
  const ctx = await requirePermission("finance.write");
  return { organizationId: await requireOrgId(), by: ctx.appUser?.id ?? null };
}

export async function readExpenseSheetAction(link: string): Promise<{ ok: true; table: string[][]; sheetId: string; gid: string } | Fail> {
  await actor();
  const at = parseSheetLink(String(link));
  if (!at) return no("This is not a link to a Google Sheet. Open the sheet and copy the address from the browser.");
  const read = await fetchGoogleSheet(at.sheetId, at.gid);
  return read.ok ? { ...read, ...at } : read;
}

const column = z.number().int().min(0).max(SHEET_LIMITS.columns);
const settingsSchema = z.object({
  columns: z.object({ date: column, amount: column, description: column, villa: column, type: column, currency: column, bearer: column } satisfies Record<keyof SheetFieldColumns, unknown>).partial(),
  currency: z.string().regex(/^[A-Z]{3}$/),
  dateOrder: z.enum(["dmy", "mdy"]).nullable(),
  bearer: z.enum(BEARER_KEYS),
  noVilla: z.union([z.literal("skip"), z.custom<`pool:${string}` | `shared:${string}` | `company:${string}`>((v) => typeof v === "string" && /^(pool|shared|company):[0-9a-f-]{36}$/.test(v))]),
  villaNames: z.record(z.string().max(SHEET_LIMITS.cell), z.string().uuid()),
});
const importSchema = z.object({
  table: z.array(z.array(z.string().max(SHEET_LIMITS.cell)).max(SHEET_LIMITS.columns)).min(2).max(SHEET_LIMITS.rows),
  settings: settingsSchema,
  /** Null when the rows came from a file. */
  sheet: z.object({ sheetId: z.string().regex(/^[A-Za-z0-9_-]{20,120}$/), gid: z.string().regex(/^\d{1,12}$/) }).nullable(),
});
export type ImportInput = z.input<typeof importSchema>;

export interface ImportCheck {
  ok: true;
  ready: { rowNo: number; date: string; type: string; description: string; villaCode: string | null; bearer: string; amountMinor: string; currency: string }[];
  problems: { rowNo: number; text: string; reason: string }[];
  /** Rows entered before, from this sheet or a file with the same row. */
  already: number;
  skipped: number;
  unknownVillas: string[];
  /** Entered from this sheet earlier, and no longer in it as they were. */
  gone: { id: string; date: string; description: string; amountMinor: string; currency: string }[];
}

async function plan(organizationId: string, input: z.output<typeof importSchema>) {
  const db = requireDb();
  const [villas, projects, pools, inPools, closed] = await Promise.all([
    sheetVillas(organizationId),
    sheetProjects(organizationId),
    listPools(organizationId),
    memberships(db, organizationId, "2000-01-01", "2999-12-31"),
    db
      .select({ start: statementPeriods.periodStart, end: statementPeriods.periodEnd, label: statementPeriods.label })
      .from(statementPeriods)
      .where(and(eq(statementPeriods.organizationId, organizationId), inArray(statementPeriods.status, ["closed", "locked"]))),
  ]);
  const read = planSheet(input.table, input.settings as SheetSettings, villas, projects.map((p) => p.id), { list: pools, of: (villa, day) => poolOn(inPools, villa, day) });
  const keyed = read.lines.map((l) => ({ ...l, key: `${organizationId}:${createHash("sha256").update(l.identity).digest("hex")}` }));

  const known = new Set<string>();
  for (let i = 0; i < keyed.length; i += 500) {
    const part = await db.select({ key: expenseLines.importKey }).from(expenseLines).where(inArray(expenseLines.importKey, keyed.slice(i, i + 500).map((l) => l.key)));
    part.forEach((r) => known.add(r.key!));
  }
  const fresh = keyed.filter((l) => !known.has(l.key));
  const shut = (date: string) => closed.find((p) => date >= p.start && date <= p.end);
  const lines = fresh.filter((l) => !shut(l.date));
  const problems = [
    ...read.problems,
    ...fresh.flatMap((l) => {
      const p = shut(l.date);
      return p ? [{ rowNo: l.rowNo, text: `${l.date} · ${l.description}`, reason: `${p.label} is closed` }] : [];
    }),
  ].sort((a, b) => a.rowNo - b.rowNo);

  // A corrected row reads as a new one, so the old line must be offered for removal or the cost counts twice.
  let gone: { id: string; date: string; description: string; amountMinor: bigint; currency: string }[] = [];
  if (input.sheet) {
    const keys = new Set(keyed.map((l) => l.key));
    gone = (
      await db
        .select({ id: expenseLines.id, date: expenseLines.expenseDate, description: expenseLines.description, amountMinor: expenseLines.amountMinor, currency: expenseLines.currency, key: expenseLines.importKey })
        .from(expenseLines)
        .innerJoin(expenseSheets, eq(expenseSheets.id, expenseLines.expenseSheetId))
        .where(and(eq(expenseSheets.organizationId, organizationId), eq(expenseSheets.sheetId, input.sheet.sheetId), eq(expenseSheets.gid, input.sheet.gid), eq(expenseLines.status, "posted")))
    ).filter((l) => !keys.has(l.key!) && !shut(l.date));
  }
  return { lines, problems, already: known.size, skipped: read.skipped, unknownVillas: read.unknownVillas, gone, codes: new Map(villas.map((v) => [v.id, v.code])) };
}

/** What would be saved. Writes nothing. */
export async function checkExpenseImportAction(input: ImportInput): Promise<ImportCheck | Fail> {
  const { organizationId } = await actor();
  const parsed = importSchema.safeParse(input);
  if (!parsed.success) return no("The table could not be read. Check the columns.");
  const p = await plan(organizationId, parsed.data);
  return {
    ok: true,
    ready: p.lines.map((l) => ({ rowNo: l.rowNo, date: l.date, type: l.type, description: l.description, villaCode: l.villaId ? (p.codes.get(l.villaId) ?? null) : null, bearer: l.bearer, amountMinor: l.amountMinor.toString(), currency: l.currency })),
    problems: p.problems,
    already: p.already,
    skipped: p.skipped,
    unknownVillas: p.unknownVillas,
    gone: p.gone.map((g) => ({ ...g, amountMinor: g.amountMinor.toString() })),
  };
}

/** Saves the new rows; with `removeGone`, also cancels lines the sheet no longer has. All or nothing. */
export async function importExpensesAction(input: ImportInput, removeGone: boolean): Promise<{ ok: true; saved: number; removed: number } | Fail> {
  const { organizationId, by } = await actor();
  const parsed = importSchema.safeParse(input);
  if (!parsed.success) return no("The table could not be read. Check the columns.");
  const p = await plan(organizationId, parsed.data);
  const gone = removeGone === true ? p.gone : [];
  const { sheet, settings } = parsed.data;
  if (p.lines.length + gone.length === 0) return no("There is nothing new to save.");

  const result = await requireDb().transaction(async (tx) => {
    let expenseSheetId: string | null = null;
    if (sheet) {
      const now = new Date();
      const [row] = await tx
        .insert(expenseSheets)
        .values({ organizationId, ...sheet, settings, createdBy: by })
        .onConflictDoUpdate({ target: [expenseSheets.organizationId, expenseSheets.sheetId, expenseSheets.gid], set: { settings, lastReadAt: now } })
        .returning({ id: expenseSheets.id });
      expenseSheetId = row!.id;
    }
    let saved = 0;
    for (let i = 0; i < p.lines.length; i += 200) {
      const rows = await tx
        .insert(expenseLines)
        .values(
          p.lines.slice(i, i + 200).map((l) => ({
            villaId: l.villaId, projectId: l.projectId, villaPoolId: l.villaPoolId, expenseType: l.type, description: l.description, amountMinor: l.amountMinor, currency: l.currency,
            expenseDate: l.date, ...bearerColumns(l.bearer), expenseSheetId, importKey: l.key, createdBy: by,
          })),
        )
        // Two people importing the same sheet at once.
        .onConflictDoNothing({ target: expenseLines.importKey, where: sql`import_key is not null` })
        .returning({ id: expenseLines.id });
      saved += rows.length;
    }
    if (gone.length) {
      // The key is let go, so the row counts again if it comes back to the sheet.
      const importKey = sql`${expenseLines.importKey} || ':gone:' || ${expenseLines.id}`;
      await tx.update(expenseLines).set({ status: "voided", importKey, updatedAt: new Date() }).where(inArray(expenseLines.id, gone.map((g) => g.id)));
    }
    return { saved, expenseSheetId };
  });
  await recordAuditEvent({
    organizationId, actorUserId: by, action: "finance.expense.import", entityType: "expense_sheet", entityId: result.expenseSheetId ?? organizationId,
    after: { saved: result.saved, removed: gone.length, removedIds: gone.map((g) => g.id), source: sheet ? "google_sheet" : "file" },
  });
  revalidatePath("/dashboard/finance", "layout");
  return { ok: true, saved: result.saved, removed: gone.length };
}
