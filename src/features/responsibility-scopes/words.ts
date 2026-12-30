/** Kinds of work a person can answer for. */
export const SCOPE_WORDS = {
  operations: "Daily operations",
  housekeeping: "Cleaning",
  maintenance: "Repairs",
  front_office: "Front desk",
  security: "Security",
  procurement: "Purchases",
  finance: "Finance",
} as const;

export const TASK_WORDS = {
  housekeeping: "Cleaning",
  maintenance: "Repairs",
  concierge: "Guest requests",
  inspection: "Checks",
  preventive: "Planned care",
  security: "Security",
} as const;

export const scopeWord = (key: string): string => (SCOPE_WORDS as Record<string, string>)[key] ?? key;
export const taskWord = (key: string): string => (TASK_WORDS as Record<string, string>)[key] ?? key;
