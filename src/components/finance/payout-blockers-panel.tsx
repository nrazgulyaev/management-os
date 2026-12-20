import Link from "next/link";
import { Card, HandoffBadge } from "@/components/dashboard/primitives";
import type { BlockerStatus, PayoutBlockerResult } from "@/features/finance/payout-blockers-pure";

const MARK: Record<BlockerStatus, { glyph: string; cls: string; tone: "ok" | "danger" | "warn" | "soft" }> = {
  ok: { glyph: "✓", cls: "text-ok", tone: "ok" },
  blocked: { glyph: "✗", cls: "text-danger", tone: "danger" },
  check: { glyph: "?", cls: "text-ink-2", tone: "warn" },
  info: { glyph: "·", cls: "text-ink-3", tone: "soft" },
};

const VERDICT_TONE = { paid: "ok", ready: "ok", review: "warn", blocked: "danger", voided: "soft" } as const;

/** "Why isn't this paid yet?" — renders the deterministic checklist. */
export function PayoutBlockersPanel({ result }: { result: PayoutBlockerResult }) {
  return (
    <Card padding="default">
      <div className="flex items-center gap-3 mb-3">
        <h2 className="text-base font-medium m-0">Why isn&apos;t this paid yet?</h2>
        <HandoffBadge tone={VERDICT_TONE[result.verdict]}>{result.verdict}</HandoffBadge>
      </div>
      <p className="text-sm text-ink-2 mt-0 mb-3">{result.headline}</p>
      <ul className="m-0 flex list-none flex-col gap-2 p-0">
        {result.rows.map((r) => (
          <li key={r.id} className="flex items-start gap-3 text-sm">
            <span className={`mt-0.5 w-4 shrink-0 text-center font-mono ${MARK[r.status].cls}`} aria-label={r.status}>
              {MARK[r.status].glyph}
            </span>
            <span className="flex-1">
              <span className="text-ink">{r.label}</span>
              {r.status === "check" && <span className="ml-2 text-[11px] uppercase tracking-wide text-ink-3">check</span>}
              <span className="block text-xs text-ink-3">{r.detail}</span>
            </span>
            {r.fix && r.status !== "ok" && (
              <Link href={r.fix.href} className="shrink-0 text-xs underline text-ink-2">
                {r.fix.label}
              </Link>
            )}
          </li>
        ))}
      </ul>
      <p className="mt-3 mb-0 text-[11px] text-ink-3">
        ✗ = the app itself refuses to move money in this state. ? = not enforced by the app, but worth a look.
      </p>
    </Card>
  );
}
