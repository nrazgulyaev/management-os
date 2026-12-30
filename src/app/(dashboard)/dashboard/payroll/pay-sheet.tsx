import { getCurrentUserContext, hasPermission } from "@/features/auth/permissions";
import type { AmountKey, Slip } from "@/features/payroll/month-pure";
import { sheetStamp, sheetTotal, type Sheet } from "@/features/payroll/sheet";
import type { ThrReason } from "@/features/payroll/thr-pure";
import { withStatutory } from "@/features/payroll/month-pure";
import { WorkCard } from "@/components/dashboard/work-page";
import { money } from "./money";
import { PayEditor, PostSheet, type PayCell, type PayRow, type SheetRefProps } from "./pay-forms";

const plain = (minor: bigint) => (Number(minor) / 100).toLocaleString("en-GB", { maximumFractionDigits: 2 });

function rowsOf(slip: Slip, sheet: Sheet): PayRow[] {
  const cell = (name: AmountKey): PayCell => ({ name, calculated: (Number(slip.calculated[name]) / 100).toLocaleString("en-GB", { maximumFractionDigits: slip.member.currency === "IDR" ? 0 : 2 }), typed: slip.edited.includes(name) ? plain(slip.amounts[name]) : "" });
  const s = sheet.settings;
  const tax: PayRow = { label: "Income tax, PPh21", hint: slip.member.ptkpStatus ?? "no tax status", takes: cell("pph21") };
  if (sheet.kind === "thr") return [{ label: "THR", adds: cell("gross") }, tax];
  return [
    { label: "Salary", hint: slip.part < slip.of ? `${slip.part} of ${slip.of} days` : undefined, adds: cell("gross") },
    { label: "BPJS health", hint: `${s.kesehatanEmployerPct}% and ${s.kesehatanEmployeePct}%`, adds: cell("employerKesehatan"), takes: cell("employeeKesehatan") },
    { label: "Old age, JHT", hint: `${s.jhtEmployerPct}% and ${s.jhtEmployeePct}%`, adds: cell("employerJht"), takes: cell("employeeJht") },
    { label: "Pension, JP", hint: `${s.jpEmployerPct}% and ${s.jpEmployeePct}%`, adds: cell("employerJp"), takes: cell("employeeJp") },
    { label: "Accidents, JKK", hint: `${s.jkkEmployerPct}%`, adds: cell("employerJkk") },
    { label: "Life, JKM", hint: `${s.jkmEmployerPct}%`, adds: cell("employerJkm") },
    tax,
  ];
}

const THR_WHY: Record<ThrReason, (s: Slip) => string> = {
  full: () => "a full month's pay",
  part: (s) => `${s.part} of 12 months`,
  no_start: () => "start date not entered, counted as a full year",
  too_new: () => "less than a month at work",
  left: () => "has left; type an amount if THR is still owed",
};

function about(slip: Slip, sheet: Sheet): string {
  const m = slip.member;
  const parts: (string | false)[] =
    sheet.kind === "thr"
      ? [THR_WHY[slip.thrReason!](slip), m.currency !== "IDR" && "THR must be paid in rupiah"]
      : [slip.part < slip.of && `${slip.part} of ${slip.of} days`, !withStatutory(m, sheet.settings) ? (m.statutoryEnabled && m.currency !== "IDR" ? "BPJS is counted in rupiah only" : "no BPJS") : !(m.bpjsHealth || m.bpjsWork || m.bpjsPension) && "tax only"];
  return [m.role, ...parts].filter(Boolean).join(", ");
}

/** Everyone in one list; a person opens into amounts, which those who run payroll can type over. */
export async function PaySheet({ sheet, post, title, aside }: { sheet: Sheet; post: string; title: string; aside?: React.ReactNode }) {
  const edits = hasPermission(await getCurrentUserContext(), "finance.write");
  const ref: SheetRefProps = sheet.kind === "thr" ? { kind: "thr", holiday: sheet.holiday! } : { kind: "salary", month: sheet.key };
  const currency = sheet.slips[0]?.member.currency ?? "IDR";
  const posted = sheet.run !== null;
  const stamp = sheetStamp(sheet.slips);
  return (
    <WorkCard title={title} count={sheet.slips.length} aside={aside}>
      <ul className="slips pay-sheet">
        {sheet.slips.map((s) => (
          <li key={s.member.id}>
            <details>
              <summary>
                <span>
                  <b>{s.member.name}</b>
                  <small>{about(s, sheet)}</small>
                </span>
                {s.edited.length > 0 && (
                  <span className="by-hand">
                    Changed by hand
                    {s.note && <small>{s.note}</small>}
                  </span>
                )}
                <span className="net">
                  <b>{money(s.netMinor, s.member.currency)}</b>
                  <small>{s.costMinor === s.netMinor ? "takes home" : `takes home, costs ${money(s.costMinor, s.member.currency)}`}</small>
                </span>
              </summary>
              <PayEditor key={`${stamp}${s.note}${s.edited}`} sheet={ref} staffId={s.member.id} rows={rowsOf(s, sheet)} note={s.note ?? ""} changed={s.edited.length > 0 || Boolean(s.note)} thr={sheet.kind === "thr"} readOnly={!edits} />
            </details>
          </li>
        ))}
      </ul>
      {sheet.left.length > 0 && <p className="case-none pay-left">Not in this list: {sheet.left.map((l) => `${l.name} (${l.why})`).join(", ")}.</p>}
      {!posted && sheet.slips.length > 0 && (
        <div className="pay-total">
          <div>
            <b>{money(sheetTotal(sheet.slips, currency), currency)}</b>
            <small>goes to Expenses and to owner statements</small>
          </div>
          {edits && <PostSheet sheet={ref} stamp={stamp} label={post} />}
        </div>
      )}
    </WorkCard>
  );
}
