"use client";

import * as React from "react";
import { Modal, ModalHeader, ModalBody, ModalFooter } from "@/components/ui/modal";
import { OWNER_KINDS } from "@/features/owners/kinds";
import { Choice, Problem, Row } from "@/components/finance/finance-form";

/** New owner: who they are and which villas are theirs. The rest is in the agreement. */

export interface OnboardOwnerValues {
  kind: keyof typeof OWNER_KINDS;
  displayName: string;
  legalName: string;
  email: string;
  phone: string;
  villaIds: string[];
}

const INITIAL: OnboardOwnerValues = { kind: "individual", displayName: "", legalName: "", email: "", phone: "", villaIds: [] };

export function OnboardOwnerModal({
  open,
  onOpenChange,
  availableVillas,
  onSubmit,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  availableVillas: { id: string; label: string }[];
  /** Resolves to what went wrong, or null when the owner is saved. */
  onSubmit: (values: OnboardOwnerValues) => Promise<string | null>;
}) {
  const [v, setV] = React.useState(INITIAL);
  const [error, setError] = React.useState<string | null>(null);
  const [busy, start] = React.useTransition();
  const set = (part: Partial<OnboardOwnerValues>) => setV((old) => ({ ...old, ...part }));

  React.useEffect(() => {
    if (open) {
      setV(INITIAL);
      setError(null);
    }
  }, [open]);

  return (
    <Modal open={open} onOpenChange={onOpenChange} size="lg" dirty={v !== INITIAL} ariaLabel="New owner">
      <ModalHeader title="New owner" description="The fee, the dates and the rest of the terms go into the agreement, which comes next." onClose={() => onOpenChange(false)} />
      <form
        className="flex min-h-0 flex-col"
        onSubmit={(e) => {
          e.preventDefault();
          start(async () => setError(await onSubmit(v).catch(() => "That did not work. Try again.")));
        }}
      >
        <ModalBody>
          <div className="fin-form">
            <Choice label="The owner is" name="kind" value={v.kind} options={OWNER_KINDS} onChange={(kind) => set({ kind })} />
            <Row label="Name" hint="As you call them every day.">
              <input name="displayName" value={v.displayName} maxLength={160} required onChange={(e) => set({ displayName: e.target.value })} />
            </Row>
            <Row label={v.kind !== "individual" ? "Registered company name" : "Full legal name"} hint={v.kind === "individual" ? "As in the passport. It goes into the agreement." : v.kind === "foreign_owned_company" ? "As in the registration documents. A PT PMA counts as an Indonesian company." : v.kind === "company_abroad" ? "As in the registration documents of its country. It goes into the agreement." : "As in the registration documents. It goes into the agreement."}>
              <input name="legalName" value={v.legalName} maxLength={200} onChange={(e) => set({ legalName: e.target.value })} />
            </Row>
            <Row label="Email" hint="They will sign in to their cabinet with it. Nothing is sent now.">
              <input name="email" type="email" value={v.email} required onChange={(e) => set({ email: e.target.value })} />
            </Row>
            <Row label="Phone">
              <input name="phone" type="tel" value={v.phone} maxLength={40} onChange={(e) => set({ phone: e.target.value })} />
            </Row>
            <VillaTicks label="Their villas" villas={availableVillas} value={v.villaIds} onChange={(villaIds) => set({ villaIds })} empty="Every villa already has an owner. Add a new villa first, or share one under Ownership shares." />
          </div>
          <Problem>{error}</Problem>
        </ModalBody>
        <ModalFooter>
          <button type="button" className="btn btn-ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? "Saving…" : "Add owner"}
          </button>
        </ModalFooter>
      </form>
    </Modal>
  );
}

export function VillaTicks({ label, villas, value, onChange, empty }: { label: string; villas: { id: string; label: string }[]; value: string[]; onChange: (ids: string[]) => void; empty: string }) {
  return (
    <fieldset className="fin-choice">
      <legend>{label}</legend>
      {villas.length === 0 && <p className="case-none">{empty}</p>}
      <div className="villa-ticks">
        {villas.map((x) => (
          <label key={x.id}>
            <input type="checkbox" checked={value.includes(x.id)} onChange={() => onChange(value.includes(x.id) ? value.filter((id) => id !== x.id) : [...value, x.id])} />
            {x.label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}
