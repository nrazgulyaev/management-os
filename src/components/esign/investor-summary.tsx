import { humanize } from "@/lib/display";
import type { InvestorCommitmentSnapshot } from "@/lib/esign/envelope-pure";

/** Money from a minor-unit string; `Number(BigInt)/100` is fine for display only. */
const money = (minor: string, currency: string) => {
  try {
    return new Intl.NumberFormat("en-US", { style: "currency", currency }).format(Number(BigInt(minor)) / 100);
  } catch {
    return `${currency} ${(Number(BigInt(minor)) / 100).toFixed(2)}`;
  }
};

/** Read-only summary of the frozen subscription / commitment terms. */
export function InvestorCommitmentSummary({
  s,
  fingerprint,
}: {
  s: InvestorCommitmentSnapshot;
  fingerprint: string;
}) {
  return (
    <section className="rounded-2xl border border-line-soft bg-surface p-6 flex flex-col gap-4">
      <h2 className="text-sm font-semibold text-ink">Subscription / commitment summary</h2>
      <dl className="grid grid-cols-2 gap-x-6 gap-y-3 text-sm">
        <div><dt className="text-ink-3">Investor</dt><dd className="text-ink">{s.investorLegalName} <span className="text-ink-3">({s.investorCode})</span></dd></div>
        <div><dt className="text-ink-3">Commitment</dt><dd className="text-ink font-mono">{s.commitmentCode}</dd></div>
        <div><dt className="text-ink-3">Project</dt><dd className="text-ink">{s.projectName ?? "Multi-project"}</dd></div>
        <div><dt className="text-ink-3">Committed amount</dt><dd className="text-ink">{money(s.committedAmountMinor, s.committedCurrency)}</dd></div>
        {s.committedCurrency !== "USD" && (
          <div><dt className="text-ink-3">USD equivalent (at commitment)</dt><dd className="text-ink">{money(s.committedAmountUsdMinor, "USD")}</dd></div>
        )}
        <div><dt className="text-ink-3">Profit share</dt><dd className="text-ink">{Number(s.profitSharePercent).toFixed(2)}%</dd></div>
        <div><dt className="text-ink-3">Capital return priority</dt><dd className="text-ink">{humanize(s.capitalReturnPriority)}</dd></div>
        {s.isLandownerJv && <div><dt className="text-ink-3">Structure</dt><dd className="text-ink">Landowner joint venture</dd></div>}
      </dl>
      <p className="text-xs text-ink-3 break-all">
        Document fingerprint: <span className="font-mono">{fingerprint}</span>
      </p>
      <p className="text-xs text-ink-3">
        These are the terms frozen when the request was sent. If the commitment is changed afterwards, the request is
        withdrawn and you will need a new one.
      </p>
    </section>
  );
}
