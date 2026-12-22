"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  approveStatement,
  generateAllForPeriod,
  markStatementSent,
} from "@/features/finance/statement-actions";

type Outcome = { ok: boolean; text: string } | null;

function Note({ outcome }: { outcome: Outcome }) {
  if (!outcome) return null;
  return (
    <span role="status" className={`text-xs ${outcome.ok ? "text-success" : "text-danger"}`}>
      {outcome.text}
    </span>
  );
}

export function StatementCardActions({
  id,
  status,
  sentToEmail,
}: {
  id: string;
  status: string;
  sentToEmail: string | null;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [outcome, setOutcome] = useState<Outcome>(null);
  const [email, setEmail] = useState(sentToEmail ?? "");

  function run(action: () => Promise<{ ok: boolean; error?: string }>, done: string) {
    setOutcome(null);
    start(async () => {
      const res = await action();
      setOutcome({ ok: res.ok, text: res.ok ? done : res.error ?? "That did not work." });
      if (res.ok) router.refresh();
    });
  }

  return (
    <>
      {status === "draft" && (
        <button
          type="button"
          className="btn btn-primary btn-sm"
          disabled={pending}
          onClick={() => run(() => approveStatement(id), "Approved.")}
        >
          {pending ? "Approving…" : "Approve"}
        </button>
      )}
      {status === "approved" && (
        <form
          className="flex items-center gap-1.5"
          onSubmit={(e) => {
            e.preventDefault();
            run(() => markStatementSent(id, email.trim()), "Statement emailed.");
          }}
        >
          <input
            name="email"
            type="email"
            required
            aria-label="Owner email"
            placeholder="owner@example.com"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="px-2 py-1 text-[12px] border border-line rounded-md"
          />
          <button className="btn btn-primary btn-sm" type="submit" disabled={pending}>
            {pending ? "Sending…" : "Email to owner"}
          </button>
        </form>
      )}
      <Note outcome={outcome} />
    </>
  );
}

export function GenerateForPeriodForm({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [outcome, setOutcome] = useState<Outcome>(null);

  return (
    <form
      className="flex gap-2 items-center"
      onSubmit={(e) => {
        e.preventDefault();
        const period = String(new FormData(e.currentTarget).get("period") ?? "");
        if (!period) return;
        setOutcome(null);
        start(async () => {
          const res = await generateAllForPeriod(period);
          setOutcome(
            res.ok
              ? { ok: true, text: `${res.count ?? 0} statement(s) generated.` }
              : { ok: false, text: res.error ?? "Could not generate statements." },
          );
          if (res.ok) {
            router.replace(`/dashboard/finance?period=${period}`);
            router.refresh();
          }
        });
      }}
    >
      <fieldset disabled={pending} className="contents">
        {children}
      </fieldset>
      <Note outcome={outcome} />
    </form>
  );
}
