import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft, Download } from "lucide-react";
import { EmptyState } from "@/components/ui/empty-state";
import { DevelopmentShell } from "@/components/development/development-shell";
import { getDb } from "@/lib/db/client";
import { requireOrgId } from "@/features/auth/require-org";
import {
  buildExport,
  isExportSystem,
  isIsoDate,
  listAccountsWithMappings,
} from "@/lib/development/accounting-export/gl-export";
import { MappingEditor } from "./_mapping-editor";

export const metadata: Metadata = { title: "Accounting export · Development OS" };
export const dynamic = "force-dynamic";

export default async function AccountingExportPage({
  searchParams,
}: {
  searchParams: Promise<{ system?: string; from?: string; to?: string; currency?: string }>;
}) {
  const sp = await searchParams;
  const db = getDb();
  if (!db) {
    return (
      <DevelopmentShell>
        <div className="page-header"><div className="left"><h1>Accounting export</h1></div></div>
        <EmptyState title="Database not configured" description="The database is not connected yet." />
      </DevelopmentShell>
    );
  }
  const organizationId = await requireOrgId();
  const system = isExportSystem(sp.system) ? sp.system : "xero";
  const today = new Date().toISOString().slice(0, 10);
  const from = isIsoDate(sp.from) ? sp.from : `${today.slice(0, 4)}-01-01`;
  const to = isIsoDate(sp.to) ? sp.to : today;
  const currency = /^[A-Za-z]{3}$/.test(sp.currency ?? "") ? sp.currency!.toUpperCase() : "USD";

  const [rows, check] = await Promise.all([
    listAccountsWithMappings(db, organizationId, system),
    buildExport(db, organizationId, { system, from, to, currency }),
  ]);
  const qs = new URLSearchParams({ system, from, to, currency }).toString();

  return (
    <DevelopmentShell>
      <div className="page-header">
        <div className="left">
          <div className="crumb">
            <Link href="/development-os">Development OS</Link> / <Link href="/development-os/finance">Finance</Link> /{" "}
            <Link href="/development-os/finance/general-ledger">General ledger</Link> / <span>Accounting export</span>
          </div>
          <h1>Accounting export</h1>
          <p className="text-[13px] text-ink-3 mt-2 max-w-[760px]">
            Download posted journals as a CSV for Xero (Manual Journal import) or Jurnal.id. Nothing is sent to either
            system; you import the file yourself. Map each of our accounts to your external account code first. One
            currency per file. {system === "jurnal" && "The Jurnal layout is an assumption: verify with your Jurnal import template."}
          </p>
        </div>
        <div className="actions">
          <Link href="/development-os/finance/general-ledger" className="btn btn-secondary btn-sm">
            <ArrowLeft className="w-4 h-4" strokeWidth={1.75} /> General ledger
          </Link>
        </div>
      </div>

      <form method="get" className="card p-4 flex flex-wrap items-end gap-3">
        <label className="text-sm">System<br />
          <select name="system" defaultValue={system} className="input">
            <option value="xero">Xero (Manual Journal)</option>
            <option value="jurnal">Jurnal.id (generic)</option>
          </select>
        </label>
        <label className="text-sm">From<br /><input type="date" name="from" defaultValue={from} className="input" /></label>
        <label className="text-sm">To<br /><input type="date" name="to" defaultValue={to} className="input" /></label>
        <label className="text-sm">Currency<br /><input name="currency" defaultValue={currency} maxLength={3} className="input w-20" /></label>
        <button className="btn btn-secondary btn-sm" type="submit">Check</button>
      </form>

      <div className="card p-4 space-y-2 text-sm">
        {check.ok ? (
          <>
            <p>{check.entryCount} posted journal{check.entryCount === 1 ? "" : "s"} ready ({currency}, {from} to {to}). Every journal balances.</p>
            <a className="btn btn-dark btn-sm inline-flex" href={`/development-os/finance/general-ledger/export/download?${qs}`}>
              <Download className="w-4 h-4" strokeWidth={1.75} /> Download CSV
            </a>
          </>
        ) : check.reason === "no_entries" ? (
          <p className="text-ink-3">No posted journals in that range and currency.</p>
        ) : (
          <>
            <p className="text-danger">Export blocked: {check.unmapped.length} account{check.unmapped.length === 1 ? " has" : "s have"} no external code.</p>
            <ul className="list-disc pl-5">
              {check.unmapped.map((a) => (<li key={a.code}><span className="font-mono">{a.code}</span> {a.name}</li>))}
            </ul>
          </>
        )}
      </div>

      {rows.length === 0 ? (
        <EmptyState title="No chart of accounts yet" description="Seed the chart of accounts on the General ledger page first." />
      ) : (
        <MappingEditor key={system} system={system} rows={rows} />
      )}
    </DevelopmentShell>
  );
}
