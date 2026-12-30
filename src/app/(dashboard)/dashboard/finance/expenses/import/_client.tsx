"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { WorkCard } from "@/components/dashboard/work-page";
import { Problem, Row } from "@/components/finance/finance-form";
import { checkExpenseImportAction, importExpensesAction, readExpenseSheetAction, type ImportCheck, type ImportInput } from "@/features/expenses/actions";
import { BEARERS, BEARER_KEYS, expenseTypeName, type Bearer } from "@/features/expenses/expense-types";
import { SHEET_FIELDS, SHEET_LIMITS, datesUnclear, findHeader, guessSettings, type NoVilla, type SheetField, type SheetSettings } from "@/features/expenses/sheet-pure";
import { showTotals } from "@/features/finance/totals";
import { readTable } from "@/features/payout-matching/read-table";
import { formatMoneyMinor } from "@/lib/money";

interface Saved {
  id: string;
  sheetId: string;
  gid: string;
  settings: SheetSettings;
  lines: number;
  read: string;
}
interface Opened {
  table: string[][];
  sheet: ImportInput["sheet"];
}
const SHOWN = 100;
const NEEDED: SheetField[] = ["date", "amount"];
const sheetUrl = (s: { sheetId: string; gid: string }) => `https://docs.google.com/spreadsheets/d/${s.sheetId}/edit#gid=${s.gid}`;

export function SheetImport({ villas, projects, pools, saved }: { pools: { id: string; name: string; projectName: string }[]; villas: { id: string; label: string }[]; projects: { id: string; name: string }[]; saved: Saved[] }) {
  const router = useRouter();
  const [link, setLink] = React.useState("");
  const [opened, setOpened] = React.useState<Opened | null>(null);
  const [settings, setSettings] = React.useState<SheetSettings | null>(null);
  const [check, setCheck] = React.useState<ImportCheck | null>(null);
  const [removeGone, setRemoveGone] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [done, setDone] = React.useState<{ saved: number; removed: number } | null>(null);
  const [reading, startReading] = React.useTransition();
  const [saving, startSaving] = React.useTransition();

  const open = (next: Opened, known?: SheetSettings) => {
    setOpened(next);
    setSettings(known ?? guessSettings(next.table, projects.length === 1 ? projects[0]!.id : null));
    setRemoveGone(false);
    setDone(null);
  };
  const openLink = (url: string, known?: SheetSettings) =>
    startReading(async () => {
      setError(null);
      const res = await readExpenseSheetAction(url).catch(() => ({ ok: false as const, error: "That did not work. Try again." }));
      if (!res.ok) return setError(res.error);
      const same = saved.find((s) => s.sheetId === res.sheetId && s.gid === res.gid);
      open({ table: res.table, sheet: { sheetId: res.sheetId, gid: res.gid } }, known ?? same?.settings);
    });
  const openFile = (file: File) =>
    startReading(async () => {
      setError(null);
      const res = await readTable(file.name, await file.arrayBuffer(), true);
      if (!res.ok) return setError(res.error);
      if (res.table.length > SHEET_LIMITS.rows) return setError(`The file has more than ${SHEET_LIMITS.rows} rows. Load one year at a time.`);
      open({ table: res.table.map((r) => r.slice(0, SHEET_LIMITS.columns)), sheet: null });
    });

  const ready = settings !== null && NEEDED.every((f) => settings.columns[f] !== undefined);
  // The check runs again after every change of the settings; an answer to an older question is dropped.
  React.useEffect(() => {
    if (!opened || !settings || !ready) return setCheck(null);
    let current = true;
    setCheck(null);
    setError(null);
    checkExpenseImportAction({ ...opened, settings }).then(
      (res) => {
        if (!current) return;
        if (res.ok) setCheck(res);
        else setError(res.error);
      },
      () => current && setError("The rows could not be checked. Try again."),
    );
    return () => {
      current = false;
    };
  }, [opened, settings, ready]);

  const save = () =>
    startSaving(async () => {
      if (!opened || !settings) return;
      setError(null);
      const res = await importExpensesAction({ ...opened, settings }, removeGone).catch(() => ({ ok: false as const, error: "Nothing was saved. Try again." }));
      if (!res.ok) return setError(res.error);
      setDone({ saved: res.saved, removed: res.removed });
      setOpened(null);
      setSettings(null);
      setLink("");
      router.refresh();
    });

  if (!opened || !settings)
    return (
      <>
        {done && (
          <section className="fin-done" role="status">
            <h2>{done.saved === 1 ? "1 cost is saved" : `${done.saved} costs are saved`}</h2>
            <p>
              {done.removed > 0 && `${done.removed} that the sheet no longer has were cancelled. `}
              Costs the owners pay will be in their next statements.
            </p>
            <Link href="/dashboard/finance/expenses" className="btn btn-secondary">
              See the expenses
            </Link>
          </section>
        )}
        <div className="fin-source">
          <WorkCard title="Google Sheet">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                openLink(link);
              }}
            >
              <Row label="Link to the sheet" hint="In the sheet press Share and set General access to “Anyone with the link”. Open the right tab before you copy the link.">
                <input type="url" value={link} onChange={(e) => setLink(e.target.value)} required placeholder="https://docs.google.com/spreadsheets/d/…" />
              </Row>
              <button type="submit" className="btn btn-primary" disabled={reading}>
                {reading ? "Opening…" : "Open the sheet"}
              </button>
            </form>
            <Problem>{error}</Problem>
            {saved.length > 0 && (
              <ul className="fin-sheets">
                {saved.map((s) => (
                  <li key={s.id}>
                    <div>
                      <a href={sheetUrl(s)} target="_blank" rel="noreferrer">
                        Sheet …{s.sheetId.slice(-6)}
                      </a>
                      <small>
                        {s.lines === 1 ? "1 cost" : `${s.lines} costs`}, last read {s.read}
                      </small>
                    </div>
                    <button type="button" className="btn btn-secondary btn-sm" disabled={reading} onClick={() => openLink(sheetUrl(s), s.settings)}>
                      Check for new rows
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </WorkCard>
          <WorkCard title="File">
            <p className="fin-say">An Excel or CSV file, for a sheet that has to stay closed. The file is read on your device; only its rows are sent.</p>
            <label className="btn btn-secondary fin-file">
              Choose a file
              <input
                type="file"
                accept=".csv,.xlsx,.xls"
                disabled={reading}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = "";
                  if (file) openFile(file);
                }}
              />
            </label>
          </WorkCard>
        </div>
      </>
    );

  const header = opened.table[findHeader(opened.table)] ?? [];
  const width = Math.max(...opened.table.map((r) => r.length));
  const set = (part: Partial<SheetSettings>) => setSettings({ ...settings, ...part });
  const names = Object.entries(settings.villaNames);
  const toSave = (check?.ready.length ?? 0) + (removeGone ? (check?.gone.length ?? 0) : 0);

  return (
    <>
      <WorkCard
        title="What is in the columns"
        note={`${opened.table.length} rows${opened.sheet ? " in the sheet" : " in the file"}`}
        aside={
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setOpened(null)}>
            Choose another
          </button>
        }
      >
        <div className="fin-form fin-columns">
          {(Object.keys(SHEET_FIELDS) as SheetField[]).map((f) => (
            <Row key={f} label={(f === "currency" ? "Column with the currency" : SHEET_FIELDS[f]) + (NEEDED.includes(f) ? " *" : "")}>
              <select value={settings.columns[f] ?? ""} onChange={(e) => set({ columns: { ...settings.columns, [f]: e.target.value === "" ? undefined : Number(e.target.value) } })}>
                <option value="">Not in the table</option>
                {Array.from({ length: width }, (_, i) => (
                  <option key={i} value={i}>
                    {header[i]?.trim() || `Column ${i + 1}`}
                  </option>
                ))}
              </select>
            </Row>
          ))}
          {settings.columns.currency === undefined && (
            <Row label="Currency of the amounts">
              <select value={settings.currency} onChange={(e) => set({ currency: e.target.value })}>
                {["IDR", "USD", "EUR", "GBP", "AUD", "SGD"].map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </select>
            </Row>
          )}
          {datesUnclear(opened.table, settings.columns.date) && (
            <Row label="03/04 in this table is">
              <select value={settings.dateOrder ?? "dmy"} onChange={(e) => set({ dateOrder: e.target.value as "dmy" | "mdy" })}>
                <option value="dmy">3 April</option>
                <option value="mdy">March 4</option>
              </select>
            </Row>
          )}
          <Row label={settings.columns.bearer === undefined ? "Who pays" : "Who pays, if empty"}>
            <select value={settings.bearer} onChange={(e) => set({ bearer: e.target.value as Bearer })}>
              {BEARER_KEYS.filter((b) => b !== "pool" || pools.length > 0).map((b) => (
                <option key={b} value={b}>
                  {BEARERS[b]}
                </option>
              ))}
            </select>
          </Row>
          <Row label="Rows without a villa">
            <select value={settings.noVilla} onChange={(e) => set({ noVilla: e.target.value as NoVilla })}>
              <option value="skip">Leave out</option>
              {pools.map((p) => (
                <option key={p.id} value={`pool:${p.id}`}>
                  {p.projectName}, {p.name}: the pool shares
                </option>
              ))}
              {projects.flatMap((p) => [
                <option key={`c${p.id}`} value={`company:${p.id}`}>
                  {projects.length > 1 ? `${p.name}: our company pays` : "Our company pays"}
                </option>,
                <option key={`s${p.id}`} value={`shared:${p.id}`}>
                  {projects.length > 1 ? `${p.name}: all owners share` : "All owners of the complex share"}
                </option>,
              ])}
            </select>
          </Row>
        </div>
        {((check?.unknownVillas.length ?? 0) > 0 || names.length > 0) && (
          <div className="fin-match">
            <h3>Which villas are these?</h3>
            <div className="fin-form fin-columns">
              {[...new Set([...names.map(([n]) => n), ...(check?.unknownVillas ?? [])])].slice(0, 30).map((name) => (
                <Row key={name} label={`“${name}”`}>
                  <select
                    value={settings.villaNames[name] ?? ""}
                    onChange={(e) => {
                      const { [name]: _old, ...rest } = settings.villaNames;
                      set({ villaNames: e.target.value ? { ...rest, [name]: e.target.value } : rest });
                    }}
                  >
                    <option value="">Do not load these rows</option>
                    {villas.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.label}
                      </option>
                    ))}
                  </select>
                </Row>
              ))}
            </div>
          </div>
        )}
      </WorkCard>

      <Problem>{error}</Problem>
      {!ready && <p className="empty-note">Choose the columns with the date and the amount.</p>}
      {ready && !check && !error && (
        <p className="empty-note" role="status">
          Reading the rows…
        </p>
      )}

      {check && check.gone.length > 0 && (
        <WorkCard title="No longer in the sheet" count={check.gone.length} note="Loaded earlier and since changed or deleted in the sheet. A changed row comes in again as new, so cancel the old one or it counts twice.">
          <ul className="fin-plain">
            {check.gone.slice(0, SHOWN).map((g) => (
              <li key={g.id}>
                <span>{g.date}</span>
                <span>{g.description}</span>
                <b>{formatMoneyMinor(BigInt(g.amountMinor), g.currency)}</b>
              </li>
            ))}
          </ul>
          <label className="fin-tick">
            <input type="checkbox" checked={removeGone} onChange={(e) => setRemoveGone(e.target.checked)} />
            Cancel {check.gone.length === 1 ? "this cost" : "these costs"} when I save
          </label>
        </WorkCard>
      )}

      {check && check.problems.length > 0 && (
        <WorkCard title="Not loaded" count={check.problems.length} note="Correct these in the table and read it again. The rest can be saved now.">
          <ul className="fin-plain">
            {check.problems.slice(0, SHOWN).map((p) => (
              <li key={p.rowNo}>
                <span>Row {p.rowNo}</span>
                <span>{p.text || "Empty"}</span>
                <b data-bad="">{p.reason}</b>
              </li>
            ))}
          </ul>
          {check.problems.length > SHOWN && <p className="work-more">and {check.problems.length - SHOWN} more</p>}
        </WorkCard>
      )}

      {check && (
        <WorkCard
          title={check.ready.length === 0 ? "Nothing new" : "New costs"}
          count={check.ready.length || undefined}
          note={[
            check.ready.length > 0 && showTotals(check.ready.map((r) => ({ amountMinor: BigInt(r.amountMinor), currency: r.currency }))),
            check.already > 0 && `${check.already} loaded before`,
            check.skipped > 0 && `${check.skipped} left out: totals, empty amounts or no villa`,
          ]
            .filter(Boolean)
            .join(" · ")}
        >
          <ul className="fin-plain wide">
            {check.ready.slice(0, SHOWN).map((r) => (
              <li key={r.rowNo}>
                <span>{r.date}</span>
                <span>
                  {r.description}
                  <small>{expenseTypeName(r.type)}</small>
                </span>
                <span>
                  {r.villaCode ?? "No villa"}
                  <small>{BEARERS[r.bearer as Bearer]}</small>
                </span>
                <b>{formatMoneyMinor(BigInt(r.amountMinor), r.currency)}</b>
              </li>
            ))}
          </ul>
          {check.ready.length > SHOWN && <p className="work-more">and {check.ready.length - SHOWN} more</p>}
          {toSave > 0 && (
            <div className="fin-save">
              <button type="button" className="btn btn-primary" disabled={saving} onClick={save}>
                {saving ? "Saving…" : check.ready.length === 0 && removeGone ? "Cancel the old costs" : `Save ${check.ready.length} ${check.ready.length === 1 ? "cost" : "costs"}`}
              </button>
            </div>
          )}
        </WorkCard>
      )}
    </>
  );
}
