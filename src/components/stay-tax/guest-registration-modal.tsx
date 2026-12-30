"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Modal, ModalBody, ModalFooter, ModalHeader } from "@/components/ui/modal";
import { saveGuestRegistrationAction } from "@/features/stay-tax/actions";
import { ID_TYPES } from "@/features/stay-tax/stay-tax-pure";

const field = "w-full min-h-[44px] rounded-md border border-line-soft bg-surface px-3 text-sm text-ink";
const label = "flex flex-col gap-1";

export interface GuestFormValues {
  guestId?: string;
  isPrimary: boolean;
  kind: "adult" | "child";
  fullName: string;
  nationality: string;
  idType: "passport" | "kitas" | "ktp" | "";
  dateOfBirth: string;
  arrivalDate: string;
  departureDate: string;
}

export function GuestRegistrationButton({
  bookingId,
  values,
  buttonLabel,
  className = "btn",
  numberOnFile,
  scannedLast4,
}: {
  bookingId: string;
  values: GuestFormValues;
  buttonLabel: string;
  className?: string;
  /** "•••• 1234" when a number is stored. */
  numberOnFile: string;
  /** Last digits of the number read from a scan at the desk, if any. */
  scannedLast4: string | null;
}) {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [v, setV] = React.useState(values);
  const [number, setNumber] = React.useState("");
  const [useScan, setUseScan] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [busy, start] = React.useTransition();
  const set = <K extends keyof GuestFormValues>(k: K, value: GuestFormValues[K]) => setV((old) => ({ ...old, [k]: value }));

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    start(async () => {
      setError(null);
      const res = await saveGuestRegistrationAction({ ...v, bookingId, idNumber: number, useScannedNumber: useScan }).catch(() => ({ ok: false as const, error: "That did not work. Try again." }));
      if (!res.ok) return setError(res.error);
      setOpen(false);
      router.refresh();
    });
  };

  return (
    <>
      <button
        type="button"
        className={className}
        onClick={() => {
          setV(values);
          setNumber("");
          setUseScan(false);
          setError(null);
          setOpen(true);
        }}
      >
        {buttonLabel}
      </button>
      <Modal open={open} onOpenChange={setOpen}>
        <form onSubmit={submit}>
          <ModalHeader title="Guest details" onClose={() => setOpen(false)} />
          <ModalBody>
            <div className="flex flex-col gap-3 text-[13px] text-ink-2 max-h-[60vh] overflow-y-auto">
              <label className={label}>
                Full name, as in the document
                <input className={field} value={v.fullName} maxLength={120} onChange={(e) => set("fullName", e.target.value)} required />
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className={label}>
                  Adult or child
                  <select className={field} value={v.kind} onChange={(e) => set("kind", e.target.value as "adult" | "child")}>
                    <option value="adult">Adult</option>
                    <option value="child">Child</option>
                  </select>
                </label>
                <label className={label}>
                  Nationality
                  <input className={field} value={v.nationality} maxLength={60} onChange={(e) => set("nationality", e.target.value)} />
                </label>
                <label className={label}>
                  Document type
                  <select className={field} value={v.idType} onChange={(e) => set("idType", e.target.value as GuestFormValues["idType"])}>
                    <option value="">Not recorded</option>
                    {Object.entries(ID_TYPES).map(([k, text]) => (
                      <option key={k} value={k}>
                        {text}
                      </option>
                    ))}
                  </select>
                </label>
                <label className={label}>
                  Document number
                  <input
                    className={field}
                    value={number}
                    maxLength={40}
                    autoComplete="off"
                    placeholder={numberOnFile ? `On file ${numberOnFile}, blank keeps it` : ""}
                    onChange={(e) => setNumber(e.target.value)}
                  />
                </label>
                <label className={label}>
                  Date of birth
                  <input type="date" className={field} value={v.dateOfBirth} onChange={(e) => set("dateOfBirth", e.target.value)} />
                </label>
                <span className="hidden sm:block" />
                <label className={label}>
                  Arrival
                  <input type="date" className={field} value={v.arrivalDate} onChange={(e) => set("arrivalDate", e.target.value)} />
                </label>
                <label className={label}>
                  Departure
                  <input type="date" className={field} value={v.departureDate} onChange={(e) => set("departureDate", e.target.value)} />
                </label>
              </div>
              {scannedLast4 && !number && (
                <label className="flex items-center gap-2 min-h-[44px]">
                  <input type="checkbox" checked={useScan} onChange={(e) => setUseScan(e.target.checked)} />
                  Use the number from the scanned document (ends {scannedLast4})
                </label>
              )}
              <p className="m-0">The number is stored encrypted and shown only by its last four characters.</p>
              {error && (
                <p role="alert" className="m-0 text-danger">
                  {error}
                </p>
              )}
            </div>
          </ModalBody>
          <ModalFooter>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => setOpen(false)} disabled={busy}>
              Close
            </button>
            <button type="submit" className="btn btn-primary btn-sm" disabled={busy}>
              {busy ? "Saving…" : "Save guest"}
            </button>
          </ModalFooter>
        </form>
      </Modal>
    </>
  );
}
