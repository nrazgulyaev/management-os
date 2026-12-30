"use client";

import { ActButton } from "@/components/finance/finance-form";
import { dismissStatementWarningAction, rebuildAllStatementTransparencyAction, rebuildStatementTransparencyAction, resolveStatementWarningAction } from "@/features/statement-transparency/actions";

type Action = typeof dismissStatementWarningAction;
const run = async (action: Action, fields: Record<string, string> = {}) => {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) form.set(k, v);
  const res = await action(null, form);
  return res.ok ? { ok: true as const } : { ok: false as const, error: res.error };
};

export function CheckAll() {
  return <ActButton label="Check again" busyLabel="Checking…" className="btn btn-secondary" act={() => run(rebuildAllStatementTransparencyAction)} />;
}

export function CheckOne({ statementId }: { statementId: string }) {
  return <ActButton label="Check again" busyLabel="Checking…" className="btn btn-secondary btn-sm" act={() => run(rebuildStatementTransparencyAction, { statementId })} />;
}

/** Closes one question: it was put right, or there was nothing wrong. */
export function CloseQuestion({ warningId }: { warningId: string }) {
  return (
    <span className="fin-two">
      <ActButton label="Put right" className="btn btn-secondary btn-sm" act={() => run(resolveStatementWarningAction, { warningId })} />
      <ActButton label="It is fine" act={() => run(dismissStatementWarningAction, { warningId })} />
    </span>
  );
}
