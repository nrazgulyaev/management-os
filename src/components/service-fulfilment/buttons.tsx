"use client";

import * as React from "react";
import { ActButton } from "@/components/direct-booking/act-button";
import { CopyLine } from "@/components/ui/copy-line";
import {
  approveVendorInvoiceAction,
  archiveServiceVendorAction,
  bridgeFulfilmentToFinanceAction,
  bridgePendingFulfilmentsToFinanceAction,
  createFulfilmentForOrderAction,
  flagGuestServiceRatingAction,
  hideGuestServiceRatingAction,
  issueVendorTokenAction,
  markVendorInvoicePaidAction,
  pauseServiceVendorAction,
  pauseVendorServiceAction,
  rejectVendorInvoiceAction,
  resumeServiceVendorAction,
  reverseFulfilmentFinanceBridgeAction,
} from "@/features/service-fulfilment/actions";
import { accountsSaid } from "@/features/service-fulfilment/fulfilment-words";

/** Single steps of jobs, suppliers and bills. The steps of one job itself are in job-controls.tsx. */

export function CreateFulfilmentForOrderButton({ orderId }: { orderId: string }) {
  return <ActButton action={createFulfilmentForOrderAction} values={{ orderId, fulfilmentType: "internal" }} label="Make a job" />;
}

export function VendorStatusButton({ id, action }: { id: string; action: "pause" | "resume" | "archive" }) {
  if (action === "resume") return <ActButton action={resumeServiceVendorAction} values={{ id }} label="Work with them again" />;
  if (action === "pause") return <ActButton action={pauseServiceVendorAction} values={{ id }} label="Pause" confirm={{ text: "Pause this supplier? New jobs cannot be given to them." }} />;
  return <ActButton action={archiveServiceVendorAction} values={{ id }} label="Remove" confirm={{ text: "Remove this supplier from the list? Old jobs and bills stay.", danger: true }} />;
}

export function PauseVendorServiceButton({ vendorId, serviceId }: { vendorId: string; serviceId: string }) {
  return <ActButton action={pauseVendorServiceAction} values={{ vendorId, serviceId }} label="Pause" look="btn-ghost" />;
}

export function InvoiceStatusButton({ id, action }: { id: string; action: "approve" | "reject" | "paid" }) {
  if (action === "approve") return <ActButton action={approveVendorInvoiceAction} values={{ id }} label="It is right" />;
  if (action === "paid") return <ActButton action={markVendorInvoicePaidAction} values={{ id }} label="It is paid" confirm={{ text: "Mark this bill as paid? This only notes it, no money is sent." }} />;
  return <ActButton action={rejectVendorInvoiceAction} values={{ id }} label="Decline" look="btn-ghost" confirm={{ text: "Decline this bill? The supplier can send a new one.", danger: true }} />;
}

export function HideRatingButton({ id }: { id: string }) {
  return <ActButton action={hideGuestServiceRatingAction} values={{ id }} label="Hide" look="btn-ghost" confirm={{ text: "Hide this rating? It will not count for the supplier." }} />;
}

export function FlagRatingButton({ id }: { id: string }) {
  return (
    <ActButton
      action={flagGuestServiceRatingAction}
      values={{ id }}
      label="Look into it"
      look="btn-ghost"
      ask={{ text: "What should the team look into?", name: "reason", label: "A few words", min: 0 }}
    />
  );
}

export function BridgeFulfilmentButton({ fulfilmentId }: { fulfilmentId: string }) {
  return (
    <ActButton
      action={bridgeFulfilmentToFinanceAction}
      values={{ fulfilmentId }}
      label="Add to accounts"
      done={(res) => ("status" in res && typeof res.status === "string" && !res.status.startsWith("skipped_already") ? accountsSaid(res.status).label : "In accounts")}
    />
  );
}

/** Finance keeps every line, so taking back only marks the job. The person must know that. */
export function ReverseBridgeButton({ fulfilmentId }: { fulfilmentId: string }) {
  return (
    <ActButton
      action={reverseFulfilmentFinanceBridgeAction}
      values={{ fulfilmentId, reason: "manual_reversal" }}
      label="Take back"
      look="btn-ghost"
      confirm={{ text: "Mark these sums as taken back? The income and cost lines stay in finance, remove them there yourself.", danger: true }}
    />
  );
}

export function BridgePendingButton() {
  return (
    <ActButton
      action={bridgePendingFulfilmentsToFinanceAction}
      values={{}}
      label="Add all to accounts"
      look="btn-primary"
      done={(res) => `${res.bridged ?? 0} added${res.failed ? `, ${res.failed} did not work` : ""}${res.skipped ? `, ${res.skipped} left out` : ""}`}
    />
  );
}

/** A page for the supplier, without sign-in. The link is shown once, so it is ready to send at once. */
export function IssueVendorTokenButton({ fulfilmentId, phone, text }: { fulfilmentId: string; phone: string | null; text: string }) {
  const [busy, start] = React.useTransition();
  const [link, setLink] = React.useState<string | null>(null);
  const [problem, setProblem] = React.useState<string | null>(null);
  const make = () =>
    start(async () => {
      const form = new FormData();
      form.set("fulfilmentId", fulfilmentId);
      const res = await issueVendorTokenAction(null, form).catch(() => null);
      if (res?.ok && res.token) return setLink(`${window.location.origin}/vendor/service/${res.token}`);
      setProblem((res && !res.ok && res.error) || "That did not work. Try again.");
    });

  if (link) {
    const to = phone?.replace(/\D/g, "").replace(/^0/, "62");
    return (
      <div className="svc-link">
        <CopyLine value={link} label="Link for the supplier" />
        {to && (
          <a className="btn btn-secondary" href={`https://wa.me/${to}?text=${encodeURIComponent(`${text}\n${link}`)}`} target="_blank" rel="noopener noreferrer">
            Send in WhatsApp
          </a>
        )}
        <p>Send it now: for safety it is shown only once.</p>
      </div>
    );
  }
  return (
    <div className="set-go">
      <button type="button" className="btn btn-secondary" disabled={busy} onClick={make}>
        {busy ? "One moment…" : "Make a link for the supplier"}
      </button>
      {problem && (
        <p className="said" data-bad role="alert">
          {problem}
        </p>
      )}
    </div>
  );
}
