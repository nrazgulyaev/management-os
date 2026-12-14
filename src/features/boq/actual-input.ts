/**
 * Pure validation for "Record actual" on a BOQ line.
 *
 * A BOQ actual is one event in the `boq_actuals` log: a delivery, a partial
 * install or an absorbed change order, measured in the line's own unit and
 * priced at the real rate paid (MAJOR units, same as the planned rate shown
 * on the line). Shared by the client form and the server action so both
 * reject the same inputs.
 */

export interface BoqActualInput {
  qty: number | string;
  rate: number | string;
  /** YYYY-MM-DD; defaults to today when empty. */
  recordedOn?: string | null;
  note?: string | null;
}

export interface BoqActualValues {
  qty: number;
  rate: number;
  recordedOn: string | null;
  note: string | null;
}

export type BoqActualValidation =
  | { ok: true; value: BoqActualValues }
  | { ok: false; error: string };

/** numeric(14,3) qty and numeric(14,2) rate both cap at < 1e11. */
const MAX_VALUE = 99_999_999_999;

function toNumber(v: number | string): number {
  if (typeof v === "number") return v;
  const cleaned = v.replace(/[\s,]/g, "");
  if (cleaned === "") return Number.NaN;
  return Number(cleaned);
}

export function validateBoqActual(
  input: BoqActualInput,
  today: string = new Date().toISOString().slice(0, 10),
): BoqActualValidation {
  const qty = toNumber(input.qty);
  if (!Number.isFinite(qty) || qty <= 0) {
    return { ok: false, error: "Quantity must be greater than 0." };
  }
  if (qty > MAX_VALUE) return { ok: false, error: "Quantity is too large." };

  const rate = toNumber(input.rate);
  if (!Number.isFinite(rate) || rate < 0) {
    return { ok: false, error: "Rate must be 0 or more." };
  }
  if (rate > MAX_VALUE) return { ok: false, error: "Rate is too large." };

  let recordedOn: string | null = null;
  const rawDate = input.recordedOn?.trim();
  if (rawDate) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(rawDate) || Number.isNaN(Date.parse(rawDate))) {
      return { ok: false, error: "Date must be a valid date." };
    }
    if (rawDate > today) {
      return { ok: false, error: "Date can't be in the future." };
    }
    recordedOn = rawDate;
  }

  const note = input.note?.trim() || null;
  if (note && note.length > 500) {
    return { ok: false, error: "Note is too long (500 characters max)." };
  }

  return {
    ok: true,
    value: {
      qty: Math.round(qty * 1000) / 1000,
      rate: Math.round(rate * 100) / 100,
      recordedOn,
      note,
    },
  };
}
