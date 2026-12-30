"use client";

import * as React from "react";
import { Problem, useSave } from "@/components/finance/finance-form";
import { confirmAgreementAction } from "@/features/owner-agreements/actions";

/** The owner's yes: a tick, the full name and the exact terms that were on the page. */
export function ConfirmAgreement({ id, termsHash, ownerName, hasFile, readOnly }: { id: string; termsHash: string; ownerName: string; hasFile: boolean; readOnly: boolean }) {
  const [name, setName] = React.useState("");
  const [agreed, setAgreed] = React.useState(false);
  const { busy, error, run } = useSave();
  return (
    <form
      className="agr-yes"
      onSubmit={(e) => {
        e.preventDefault();
        run(() => confirmAgreementAction({ id, name, termsHash, agreed }));
      }}
    >
      <h2>Confirm the agreement</h2>
      <label className="agr-tick">
        <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} />
        <span>{hasFile ? "I have read the terms above and the attached contract, and I accept them." : "I have read the terms above and I accept them."}</span>
      </label>
      <label className="agr-name">
        <span>Your full name</span>
        <input value={name} autoComplete="name" placeholder={ownerName} maxLength={160} onChange={(e) => setName(e.target.value)} />
      </label>
      <button type="submit" className="btn btn-primary" disabled={busy || readOnly || !agreed || name.trim().length < 3}>
        {busy ? "Confirming…" : "Confirm"}
      </button>
      <p>{readOnly ? "You are viewing as this owner. Only the owner can confirm." : "We keep the time, your name and these exact terms with your confirmation."}</p>
      <Problem>{error}</Problem>
    </form>
  );
}
