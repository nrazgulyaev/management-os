/**
 * "Why isn't this paid yet?" — deterministic checklist over a statement's
 * real state. Pure (no I/O). Every row maps to a rule the code enforces
 * (marked `enforced: true`) or is labelled "check" when the code does NOT
 * stop the payout but a human should look.
 *
 * Rules enforced today (src/features/finance/actions.ts):
 *  - statement lifecycle draft → issued → approved → paid (voided from any)
 *  - payout line lifecycle pending → approved → paid (failed/cancelled/reopen)
 *  - line → paid and batch → paid are refused while the statement's
 *    owner_state is "disputed"
 *  - a batch cannot be marked paid while any of its lines is still pending
 *  - batch lifecycle draft → approved → paid (cancelled terminal)
 *  - a line's currency must equal its batch's currency (checked at create)
 * NOT enforced (labelled "check"): payout method present, line vs statement
 * currency, non-positive net, period still open, future scheduled date.
 */

export type BlockerStatus = "ok" | "blocked" | "check" | "info";

export interface BlockerRow {
  id: string;
  label: string;
  status: BlockerStatus;
  /** True when the app itself refuses the payout in this state. */
  enforced: boolean;
  detail: string;
  fix?: { label: string; href: string };
}

export interface PayoutBlockerInput {
  statementId: string;
  statement: {
    status: string; // draft | issued | approved | paid | voided
    ownerState: string; // pending | viewed | acknowledged | disputed | auto_acknowledged | superseded
    netPayoutMinor: number;
    currency: string;
    ownerId: string;
  };
  period: { label: string; status: string } | null;
  lines: {
    id: string;
    status: string; // pending | approved | paid | failed | cancelled
    amountMinor: number;
    currency: string;
    payoutMethodId: string | null;
    payoutBatchId: string | null;
    scheduledFor: string | null; // YYYY-MM-DD
  }[];
  batches: { id: string; code: string; status: string; currency: string; pendingLineCount: number }[];
  ownerPayoutMethods: { id: string; currency: string }[];
  today: string; // YYYY-MM-DD
}

export interface PayoutBlockerResult {
  verdict: "paid" | "voided" | "blocked" | "ready" | "review";
  headline: string;
  rows: BlockerRow[];
}

const STATEMENTS = "/dashboard/finance/statements";
const PAYOUTS = "/dashboard/finance/payouts";

export function explainPayoutBlockers(input: PayoutBlockerInput): PayoutBlockerResult {
  const { statement: s, lines, batches } = input;
  const rows: BlockerRow[] = [];
  const stmtHref = `${STATEMENTS}/${input.statementId}`;

  // 1. Statement lifecycle
  if (s.status === "voided") {
    rows.push({ id: "statement_status", label: "Statement is active", status: "blocked", enforced: true,
      detail: "This statement is voided; nothing is payable against it.", fix: { label: "Regenerate the statement", href: `${STATEMENTS}/new` } });
  } else if (s.status === "draft" || s.status === "issued") {
    rows.push({ id: "statement_status", label: "Statement approved", status: "blocked", enforced: true,
      detail: s.status === "draft"
        ? "Still a draft. The lifecycle is draft → issued → approved → paid, so it must be issued, then approved."
        : "Issued but not approved yet. It must be approved before it can be marked paid.",
      fix: { label: "Open statement actions", href: stmtHref } });
  } else {
    rows.push({ id: "statement_status", label: "Statement approved", status: "ok", enforced: true,
      detail: s.status === "paid" ? "Statement is marked paid." : "Approved — it can be marked paid once the money has moved." });
  }

  // 2. Owner dispute
  if (s.ownerState === "disputed") {
    rows.push({ id: "dispute", label: "No open owner dispute", status: "blocked", enforced: true,
      detail: "The owner disputed this statement. Payout lines cannot be marked paid and batches cannot be paid while it is disputed.",
      fix: { label: "Resolve the dispute", href: "/dashboard/finance/disputes" } });
  } else {
    rows.push({ id: "dispute", label: "No open owner dispute", status: "ok", enforced: true,
      detail: `Owner state: ${s.ownerState.replace("_", " ")}.` });
  }

  // 3. Net amount
  if (s.netPayoutMinor <= 0) {
    rows.push({ id: "net", label: "Positive net payout", status: "check", enforced: false,
      detail: "Net payout is zero or negative, so there is nothing to pay out (a negative balance is owed to the operator). The app does not block a line, but it should not be paid.",
      fix: { label: "Review statement lines", href: stmtHref } });
  } else {
    rows.push({ id: "net", label: "Positive net payout", status: "ok", enforced: false, detail: "Net payout is positive." });
  }

  // 4. Payout lines
  const live = lines.filter((l) => l.status !== "cancelled");
  if (lines.length === 0) {
    rows.push({ id: "line_exists", label: "Payout line created", status: "blocked", enforced: false,
      detail: "No payout line is linked to this statement. Statements do not pay themselves — create a payout line (and batch it) to schedule the transfer.",
      fix: { label: "Go to payouts", href: PAYOUTS } });
  } else if (live.length === 0) {
    rows.push({ id: "line_exists", label: "Payout line created", status: "blocked", enforced: true,
      detail: "All linked payout lines are cancelled. Reopen one (cancelled → pending) or create a new line.",
      fix: { label: "Go to payouts", href: PAYOUTS } });
  } else {
    rows.push({ id: "line_exists", label: "Payout line created", status: "ok", enforced: false,
      detail: `${live.length} payout line${live.length === 1 ? "" : "s"} linked.` });
  }

  for (const l of live) {
    const tag = `Line ${l.id.slice(0, 8)}`;
    if (l.status === "pending") {
      rows.push({ id: `line_${l.id}_status`, label: `${tag} approved`, status: "blocked", enforced: true,
        detail: "Pending. A payout line must be approved before it can be marked paid.", fix: { label: "Approve in payouts", href: PAYOUTS } });
    } else if (l.status === "failed") {
      rows.push({ id: `line_${l.id}_status`, label: `${tag} not failed`, status: "blocked", enforced: true,
        detail: "The transfer failed. Fix the cause, then re-approve (failed → approved) or reopen it.", fix: { label: "Fix in payouts", href: PAYOUTS } });
    } else if (l.status === "approved") {
      rows.push({ id: `line_${l.id}_status`, label: `${tag} approved`, status: "ok", enforced: true,
        detail: "Approved — ready to mark paid once the transfer is made." });
    } else {
      rows.push({ id: `line_${l.id}_status`, label: `${tag} paid`, status: "ok", enforced: true, detail: "Paid." });
    }

    // Batch
    if (l.status !== "paid") {
      if (!l.payoutBatchId) {
        rows.push({ id: `line_${l.id}_batch`, label: `${tag} in a batch`, status: "info", enforced: false,
          detail: "Not in a batch. A line can be paid on its own; batching is optional." });
      } else {
        const b = batches.find((x) => x.id === l.payoutBatchId);
        if (!b) {
          rows.push({ id: `line_${l.id}_batch`, label: `${tag} batch`, status: "check", enforced: false, detail: "Batch could not be loaded." });
        } else if (b.status === "cancelled") {
          rows.push({ id: `line_${l.id}_batch`, label: `Batch ${b.code} active`, status: "blocked", enforced: true,
            detail: "The batch is cancelled (terminal). Move the line to another batch or create a new one.", fix: { label: "Go to payouts", href: PAYOUTS } });
        } else if (b.status === "draft") {
          rows.push({ id: `line_${l.id}_batch`, label: `Batch ${b.code} approved`, status: "blocked", enforced: true,
            detail: "The batch is still a draft. The batch lifecycle is draft → approved → paid.", fix: { label: "Approve the batch", href: PAYOUTS } });
        } else if (b.status === "approved" && b.pendingLineCount > 0) {
          rows.push({ id: `line_${l.id}_batch`, label: `Batch ${b.code} can be paid`, status: "blocked", enforced: true,
            detail: `${b.pendingLineCount} line(s) in the batch are still pending approval; a batch cannot be marked paid until they are approved or cancelled.`, fix: { label: "Review batch lines", href: PAYOUTS } });
        } else {
          rows.push({ id: `line_${l.id}_batch`, label: `Batch ${b.code} approved`, status: "ok", enforced: true,
            detail: b.status === "paid" ? "Batch is paid." : "Batch approved — mark it paid after the transfer." });
        }
        if (b && b.currency !== l.currency) {
          rows.push({ id: `line_${l.id}_batchccy`, label: `${tag} currency matches batch`, status: "blocked", enforced: true,
            detail: `Line is ${l.currency} but batch ${b.code} is ${b.currency}. Currencies must match (enforced when a line is created).`, fix: { label: "Go to payouts", href: PAYOUTS } });
        }
      }

      // Currency vs statement (not enforced)
      if (l.currency !== s.currency) {
        rows.push({ id: `line_${l.id}_stmtccy`, label: `${tag} currency matches statement`, status: "check", enforced: false,
          detail: `Line is ${l.currency}, statement is ${s.currency}. The app does not convert or block this — confirm the amount is intended.`, fix: { label: "Review statement", href: stmtHref } });
      }

      // Payout method (not enforced)
      if (!l.payoutMethodId) {
        const methods = input.ownerPayoutMethods;
        rows.push({ id: `line_${l.id}_method`, label: `${tag} payout method`, status: "check", enforced: false,
          detail: methods.length === 0
            ? "No payout method on the line and the owner has none on file. The app does not block the line, but there are no bank details to pay into."
            : "No payout method selected on the line, although the owner has one on file.",
          fix: { label: methods.length === 0 ? "Add owner payout details" : "Select a method in payouts", href: methods.length === 0 ? `/dashboard/owners/${s.ownerId}` : PAYOUTS } });
      } else {
        const m = input.ownerPayoutMethods.find((x) => x.id === l.payoutMethodId);
        if (m && m.currency !== l.currency) {
          rows.push({ id: `line_${l.id}_method`, label: `${tag} payout method currency`, status: "check", enforced: false,
            detail: `Payout method is ${m.currency} but the line is ${l.currency}; the receiving account may need a conversion.` });
        } else {
          rows.push({ id: `line_${l.id}_method`, label: `${tag} payout method`, status: "ok", enforced: false, detail: "Payout method selected." });
        }
      }

      if (l.scheduledFor && l.scheduledFor > input.today) {
        rows.push({ id: `line_${l.id}_sched`, label: `${tag} scheduled date`, status: "info", enforced: false,
          detail: `Scheduled for ${l.scheduledFor} — not due yet.` });
      }
    }
  }

  // 5. Period
  if (input.period && input.period.status === "open" && s.status !== "paid") {
    rows.push({ id: "period", label: "Period closed", status: "check", enforced: false,
      detail: `${input.period.label} is still open, so source figures can still change. The app does not require it to be closed before paying.`,
      fix: { label: "Statement periods", href: "/dashboard/finance/periods" } });
  }

  const blocked = rows.filter((r) => r.status === "blocked").length;
  const checks = rows.filter((r) => r.status === "check").length;
  const allLinesPaid = live.length > 0 && live.every((l) => l.status === "paid");

  let verdict: PayoutBlockerResult["verdict"];
  let headline: string;
  if (s.status === "voided") {
    verdict = "voided";
    headline = "This statement is voided — it will not be paid.";
  } else if (blocked === 0 && s.status === "paid" && allLinesPaid) {
    verdict = "paid";
    headline = "Paid — the statement and its payout lines are all settled.";
  } else if (blocked > 0) {
    verdict = "blocked";
    headline = `${blocked} thing${blocked === 1 ? " is" : "s are"} holding this up.`;
  } else if (checks > 0) {
    verdict = "review";
    headline = "Nothing is blocking it in the app, but a few items need a human check.";
  } else {
    verdict = "ready";
    headline = "No blockers — it is ready to be marked paid once the transfer is made.";
  }
  return { verdict, headline, rows };
}
