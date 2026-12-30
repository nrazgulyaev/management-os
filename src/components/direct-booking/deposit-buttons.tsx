"use client";

import { cancelDepositAction, createOrRecreateDepositSessionAction, markDepositFailedAction, markDepositManuallyPaidAction } from "@/features/direct-booking/deposit-actions";
import { ActButton } from "./act-button";

export const CreateOrRecreateSessionButton = ({ requestId, again }: { requestId: string; again: boolean }) => (
  <ActButton
    action={createOrRecreateDepositSessionAction}
    values={{ requestId }}
    label={again ? "Make a new link" : "Make a payment link"}
    look={again ? "btn-ghost" : "btn-secondary"}
    confirm={again ? { text: "Make a new payment link? The old one stops working." } : undefined}
  />
);

export const MarkDepositPaidButton = ({ id }: { id: string }) => (
  <ActButton
    action={markDepositManuallyPaidAction}
    values={{ id }}
    label="Mark as paid"
    look="btn-primary"
    confirm={{ text: "Mark this payment as paid? Do it only when the money has reached you." }}
  />
);

export const MarkDepositFailedForm = ({ id }: { id: string }) => (
  <ActButton action={markDepositFailedAction} values={{ id }} label="It failed" look="btn-ghost" ask={{ text: "Mark this payment as failed?", name: "reason", label: "What happened", min: 0 }} />
);

export const CancelDepositButton = ({ id }: { id: string }) => (
  <ActButton action={cancelDepositAction} values={{ id }} label="Cancel payment" look="btn-ghost" confirm={{ text: "Cancel this payment? The guest can no longer pay by this link.", danger: true }} />
);
