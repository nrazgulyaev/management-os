import "server-only";

import { and, asc, eq, gte, lte } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { chartOfAccounts, glExportAccountMappings, journalEntries, journalLines } from "@/lib/db/schema/general-ledger";
import {
  buildExportCsv,
  findUnmapped,
  type ExportEntry,
  type ExportMap,
  type ExportSystem,
} from "./gl-export-pure";

export const EXPORT_SYSTEMS: ExportSystem[] = ["xero", "jurnal"];
export const isExportSystem = (v: unknown): v is ExportSystem => v === "xero" || v === "jurnal";
export const isIsoDate = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v));

type Db = NonNullable<ReturnType<typeof getDb>>;

export async function loadMap(db: Db, organizationId: string, system: ExportSystem): Promise<ExportMap> {
  const rows = await db
    .select()
    .from(glExportAccountMappings)
    .where(and(eq(glExportAccountMappings.organizationId, organizationId), eq(glExportAccountMappings.system, system)));
  const m: ExportMap = {};
  for (const r of rows) m[r.accountCode] = { code: r.externalCode, name: r.externalName };
  return m;
}

/** Posted journal entries of one currency in [from, to], with lines + accounts. Org-scoped. */
export async function loadEntries(
  db: Db,
  organizationId: string,
  from: string,
  to: string,
  currency: string,
): Promise<ExportEntry[]> {
  const rows = await db
    .select({
      entryId: journalEntries.id,
      entryDate: journalEntries.entryDate,
      memo: journalEntries.memo,
      currency: journalEntries.currency,
      sortOrder: journalLines.sortOrder,
      lineMemo: journalLines.lineMemo,
      debit: journalLines.debitMinor,
      credit: journalLines.creditMinor,
      code: chartOfAccounts.code,
      name: chartOfAccounts.name,
    })
    .from(journalEntries)
    .innerJoin(
      journalLines,
      and(eq(journalLines.entryId, journalEntries.id), eq(journalLines.organizationId, journalEntries.organizationId)),
    )
    .innerJoin(
      chartOfAccounts,
      and(eq(chartOfAccounts.id, journalLines.accountId), eq(chartOfAccounts.organizationId, journalEntries.organizationId)),
    )
    .where(
      and(
        eq(journalEntries.organizationId, organizationId),
        eq(journalEntries.status, "posted"),
        eq(journalEntries.currency, currency),
        gte(journalEntries.entryDate, from),
        lte(journalEntries.entryDate, to),
      ),
    )
    .orderBy(asc(journalEntries.entryDate), asc(journalEntries.createdAt), asc(journalEntries.id), asc(journalLines.sortOrder));
  const byId = new Map<string, ExportEntry>();
  for (const r of rows) {
    let e = byId.get(r.entryId);
    if (!e) {
      e = { id: r.entryId, entryDate: r.entryDate, memo: r.memo, currency: r.currency, lines: [] };
      byId.set(r.entryId, e);
    }
    e.lines.push({ accountCode: r.code, accountName: r.name, debitMinor: r.debit, creditMinor: r.credit, lineMemo: r.lineMemo });
  }
  return [...byId.values()];
}

export type ExportResult =
  | { ok: true; csv: string; entryCount: number }
  | { ok: false; reason: "no_entries" }
  | { ok: false; reason: "unmapped"; unmapped: { code: string; name: string }[] };

export async function buildExport(
  db: Db,
  organizationId: string,
  p: { system: ExportSystem; from: string; to: string; currency: string },
): Promise<ExportResult> {
  const [entries, map] = await Promise.all([
    loadEntries(db, organizationId, p.from, p.to, p.currency),
    loadMap(db, organizationId, p.system),
  ]);
  if (entries.length === 0) return { ok: false, reason: "no_entries" };
  const unmapped = findUnmapped(entries, map);
  if (unmapped.length > 0) return { ok: false, reason: "unmapped", unmapped };
  return { ok: true, csv: buildExportCsv(p.system, entries, map), entryCount: entries.length };
}

export async function listAccountsWithMappings(db: Db, organizationId: string, system: ExportSystem) {
  const [accts, map] = await Promise.all([
    db
      .select({ code: chartOfAccounts.code, name: chartOfAccounts.name, type: chartOfAccounts.type })
      .from(chartOfAccounts)
      .where(and(eq(chartOfAccounts.organizationId, organizationId), eq(chartOfAccounts.isActive, true)))
      .orderBy(asc(chartOfAccounts.code)),
    loadMap(db, organizationId, system),
  ]);
  return accts.map((a) => ({ ...a, externalCode: map[a.code]?.code ?? "", externalName: map[a.code]?.name ?? "" }));
}
