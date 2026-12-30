/** Months as "2026-04". */

export const addMonths = (month: string, n: number) => {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y!, m! - 1 + n, 1)).toISOString().slice(0, 7);
};

export const readMonth = (value: string | undefined, fallback: string) => (value && /^20\d{2}-(0[1-9]|1[0-2])$/.test(value) ? value : fallback);

/** "April 2026", or "Apr". */
export const monthName = (month: string, style: "long" | "short" = "long") =>
  new Date(`${month.slice(0, 7)}-01T00:00:00Z`).toLocaleDateString("en-US", { month: style, timeZone: "UTC", ...(style === "long" ? { year: "numeric" } : {}) });
