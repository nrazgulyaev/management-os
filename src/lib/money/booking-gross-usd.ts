import { sql, type SQL } from "drizzle-orm";

/**
 * Fixed USD/IDR rate used by the cabinet read-models (dashboard, bookings,
 * finance, owner portal). Same value as their display formatters.
 */
export const BOOKING_FX_USD_TO_IDR = 15_800;

/**
 * SQL expression for a booking's gross amount in USD.
 *
 * `bookings.gross_amount` is stored in the booking's own `currency` (USD by
 * default, but IDR bookings exist). Summing it raw as USD read a Rp 4.8M
 * booking as US$4.8M and inflated every revenue KPI. Use this inside SUM()
 * / ORDER BY instead of the bare column.
 *
 * @param alias table alias of `bookings` in the query ("b"), or null when
 *              the columns are referenced unqualified.
 */
export function bookingGrossUsdSql(alias: string | null = "b"): SQL {
  if (alias !== null && !/^[a-z_][a-z0-9_]*$/i.test(alias)) {
    throw new Error(`invalid SQL alias: ${alias}`);
  }
  const p = alias ? `${alias}.` : "";
  return sql.raw(
    `(CASE WHEN ${p}currency = 'IDR' THEN ${p}gross_amount / ${BOOKING_FX_USD_TO_IDR} ELSE ${p}gross_amount END)`,
  );
}
