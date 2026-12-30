"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Modal, ModalBody, ModalFooter, ModalHeader } from "@/components/ui/modal";
import { setPayoutLineStatusAction } from "@/features/finance/actions";

/** Declining an owner's own request needs a reason, which the owner reads in the cabinet. */
export function DeclineWithdrawal({ lineId, ownerName, amount }: { lineId: string; ownerName: string; amount: string }) {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [pending, start] = React.useTransition();
  const submit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    setError(null);
    start(async () => {
      const res = await setPayoutLineStatusAction(null, fd);
      if (!res.ok) return setError(res.error);
      setOpen(false);
      router.refresh();
    });
  };
  return (
    <>
      <button type="button" className="btn btn-sm btn-ghost" onClick={() => setOpen(true)}>Decline</button>
      <Modal open={open} onOpenChange={setOpen} size="sm">
        <form onSubmit={submit}>
          <ModalHeader title="Decline the request" description={`${ownerName}, ${amount}. The money stays on the balance.`} onClose={() => setOpen(false)} />
          <ModalBody>
            <input type="hidden" name="id" value={lineId} />
            <input type="hidden" name="next" value="cancelled" />
            <label className="flex flex-col gap-2">
              <span className="text-label">Reason, the owner will read it</span>
              <textarea name="reason" required rows={3} maxLength={500} className="textarea" />
            </label>
            {error && <p role="alert" className="text-sm text-danger mt-2">{error}</p>}
          </ModalBody>
          <ModalFooter>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => setOpen(false)}>Keep it</button>
            <button type="submit" className="btn btn-danger btn-sm" disabled={pending}>{pending ? "Declining…" : "Decline"}</button>
          </ModalFooter>
        </form>
      </Modal>
    </>
  );
}
