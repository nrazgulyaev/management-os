/** What a guest page needs to know about paying for a held stay. */

export type StayPaymentState =
  /** Company takes no online payment: a manager answers. */
  | "by_manager"
  /** The guest has not sent their details yet. */
  | "details_needed"
  | "ready_to_pay"
  /** Link opened, money not confirmed yet. Returning to the page proves nothing. */
  | "waiting"
  | "confirmed"
  | "expired"
  | "cancelled"
  /** Paid, but the booking needs a person. Never say "confirmed" here. */
  | "paid_needs_person"
  | "refunded";

export interface StayPaymentView {
  state: StayPaymentState;
  villaId: string;
  villaName: string;
  checkIn: string;
  checkOut: string;
  nights: number;
  guests: number;
  currency: string;
  /** Minor units as strings, two decimals for every currency. */
  totalMinor: string;
  /** To pay now, in the booking's currency. */
  dueNowMinor: string;
  /** Left to pay later; "0" when paid in full. */
  laterMinor: string;
  /** What the card or wallet is charged. Same as dueNow when the price is in rupiah. */
  charge: { currency: string; amountMinor: string; fxRate: string | null } | null;
  checkoutUrl: string | null;
  payUntil: string | null;
  /** Money that has reached us; null while nothing has. */
  paidMinor: string | null;
  bookingCode: string | null;
}

export type StartStayPayment = { ok: true; checkoutUrl: string } | { ok: false; error: string };
