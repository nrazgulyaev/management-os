import type { Tone } from "@/components/dashboard/work-page";

/** What a statement's status means for the person doing the books. */
export const STATEMENT_STATE: Record<string, { tone: Tone; words: string }> = {
  draft: { tone: "warn", words: "To approve" },
  pending_approval: { tone: "warn", words: "To approve" },
  issued: { tone: "warn", words: "To approve" },
  approved: { tone: "danger", words: "To send" },
  sent: { tone: "ok", words: "Sent" },
  paid: { tone: "ok", words: "Paid" },
  disputed: { tone: "danger", words: "Disputed" },
  voided: { tone: "quiet", words: "Cancelled" },
  cancelled: { tone: "quiet", words: "Cancelled" },
};

export const isStatementCancelled = (status: string) => status === "voided" || status === "cancelled";
export const isStatementOut = (status: string) => status === "sent" || status === "paid";

/** What the owner did with a statement they received. */
export const OWNER_ANSWER: Record<string, string> = {
  pending: "Not opened yet",
  viewed: "Opened, no answer yet",
  acknowledged: "Agreed",
  auto_acknowledged: "Agreed by default",
  disputed: "Does not agree",
  superseded: "Replaced by a new one",
};
