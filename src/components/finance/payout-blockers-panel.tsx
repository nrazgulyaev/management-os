import Link from "next/link";
import { WorkCard, StateDot, type Tone } from "@/components/dashboard/work-page";
import type { PayoutBlockerResult } from "@/features/finance/payout-blockers-pure";

const VERDICT: Record<PayoutBlockerResult["verdict"], { tone: Tone; words: string }> = {
  paid: { tone: "ok", words: "Paid" },
  ready: { tone: "ok", words: "Ready to pay" },
  review: { tone: "warn", words: "Worth a look" },
  blocked: { tone: "danger", words: "Something is missing" },
  voided: { tone: "quiet", words: "Cancelled" },
};

/** "Why isn't this paid yet?": open points first and in full, what is fine in one line. */
export function PayoutBlockersPanel({ result }: { result: PayoutBlockerResult }) {
  const open = result.rows.filter((r) => r.status === "blocked" || r.status === "check");
  const fine = result.rows.filter((r) => r.status === "ok");
  return (
    <WorkCard title="Before the payout" aside={<StateDot tone={VERDICT[result.verdict].tone}>{VERDICT[result.verdict].words}</StateDot>}>
      {open.length === 0 ? (
        <p className="case-text">{result.headline}</p>
      ) : (
        <ul className="todo">
          {open.map((r) => (
            <li key={r.id} data-tone={r.status === "blocked" ? "danger" : "warn"}>
              <b>{r.label}</b>
              <p>{r.detail}</p>
              {r.fix && <Link href={r.fix.href} className="btn btn-secondary btn-sm">{r.fix.label}</Link>}
            </li>
          ))}
        </ul>
      )}
      {fine.length > 0 && <p className="case-none">Already fine: {fine.map((r) => r.label.replace(/^[A-Z](?=[a-z])/, (c) => c.toLowerCase())).join(", ")}.</p>}
    </WorkCard>
  );
}
