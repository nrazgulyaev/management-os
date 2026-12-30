/**
 * Client-safe types + constants for the payout account form.
 *
 * Kept separate from payout-edit-actions.ts because that file is
 * "use server" and may export ONLY async functions.
 */

export type PayoutMethodTypeValue = "bank_idr" | "bank_intl" | "wise";

export interface PayoutMethodTypeOption {
  value: PayoutMethodTypeValue;
  label: string;
}

export const PAYOUT_METHOD_TYPE_OPTIONS: PayoutMethodTypeOption[] = [
  { value: "bank_idr", label: "Indonesian bank" },
  { value: "bank_intl", label: "International bank" },
  { value: "wise", label: "Wise" },
];

/** Result of asking for a code. The code itself is only ever in the email. */
export type PayoutCodeState =
  | { ok: true; sentTo: string }
  | { ok: false; error: string };

/** Result of checking the code and saving the account. */
export type PayoutSaveState = { ok: boolean; error?: string };

/** Read shape for pre-filling the edit form (last digits only). */
export interface PayoutEditView {
  hasMethod: boolean;
  methodType: PayoutMethodTypeValue;
  currency: string;
  accountLabel: string;
  bankName: string;
  last4: string | null;
}
