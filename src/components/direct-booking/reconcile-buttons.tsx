"use client";

import {
  expireDepositNowAction,
  postDirectBookingRevenueAction,
  reconcilePendingDirectBookingsAction,
  reverseDirectBookingFinanceLinkAction,
} from "@/features/direct-booking/reconcile-actions";
import { incomeSaid } from "@/features/direct-booking/words";
import { ActButton } from "./act-button";

export const PostRevenueButton = ({ requestId }: { requestId: string }) => (
  <ActButton action={postDirectBookingRevenueAction} values={{ requestId }} label="Add to the statement" done={(r) => incomeSaid(r.status ?? "posted").label} />
);

export const ReverseLinkForm = ({ id }: { id: string }) => (
  <ActButton
    action={reverseDirectBookingFinanceLinkAction}
    values={{ id }}
    label="Take it back"
    look="btn-secondary"
    ask={{ text: "Take this income out of the owner's statement?", name: "reason", label: "Why", min: 3, danger: true }}
  />
);

export const ReconcilePendingButton = () => (
  <ActButton
    action={reconcilePendingDirectBookingsAction}
    values={{}}
    label="Add waiting income"
    look="btn-primary"
    done={(r) => `Added ${r.posted ?? 0}, skipped ${r.skipped ?? 0}, failed ${r.failed ?? 0}`}
  />
);

export const ExpireDepositNowButton = ({ id }: { id: string }) => (
  <ActButton action={expireDepositNowAction} values={{ id }} label="Close" look="btn-ghost" confirm={{ text: "Close this unpaid payment? The link stops working and the dates are released.", danger: true }} />
);
