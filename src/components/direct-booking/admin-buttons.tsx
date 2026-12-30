"use client";

import {
  approveDirectBookingRequestAction,
  cancelDirectBookingHoldAction,
  convertDirectBookingRequestToBookingAction,
  markDirectBookingUnderReviewAction,
  rejectDirectBookingRequestAction,
} from "@/features/direct-booking/actions";
import { ActButton } from "./act-button";

export const MarkUnderReviewButton = ({ id }: { id: string }) => <ActButton action={markDirectBookingUnderReviewAction} values={{ id }} label="I am looking at it" look="btn-ghost" />;

export const ApproveRequestForm = ({ id }: { id: string }) => (
  <ActButton
    action={approveDirectBookingRequestAction}
    values={{ id }}
    label="Approve"
    look="btn-primary"
    ask={{ text: "Approve this request? The guest sees that the stay is approved.", name: "decisionNote", label: "Note for the team, if you need one", min: 0 }}
  />
);

export const RejectRequestForm = ({ id }: { id: string }) => (
  <ActButton
    action={rejectDirectBookingRequestAction}
    values={{ id }}
    label="Decline"
    look="btn-ghost"
    ask={{ text: "Decline this request? The dates are released and the guest sees that the stay was declined.", name: "decisionNote", label: "Why, for the team", min: 0, danger: true }}
  />
);

/** Paid: the booking is confirmed. Not paid: only some roles may book, and the booking stays unconfirmed. */
export function ConvertToBookingButton({ id, paid, canOverride = false }: { id: string; paid: boolean; canOverride?: boolean }) {
  const done = (r: { bookingCode?: string }) => (r.bookingCode ? `Booked: ${r.bookingCode}` : "Booked");
  if (paid)
    return <ActButton action={convertDirectBookingRequestToBookingAction} values={{ id, finalStatus: "confirmed" }} label="Make the booking" look="btn-primary" done={done} />;
  if (!canOverride) return null;
  return (
    <ActButton
      action={convertDirectBookingRequestToBookingAction}
      values={{ id, finalStatus: "confirmed", convertWithoutDeposit: "true" }}
      label="Book without payment"
      ask={{ text: "Book without payment? The booking is made but stays unconfirmed until somebody confirms it.", name: "overrideReason", label: "Why, for the team", min: 0 }}
      done={done}
    />
  );
}

export const CancelHoldButton = ({ id }: { id: string }) => (
  <ActButton
    action={cancelDirectBookingHoldAction}
    values={{ id }}
    label="Release the dates"
    look="btn-ghost"
    confirm={{ text: "Release these dates? Other guests can book them at once, and this guest has to start again.", danger: true }}
  />
);
