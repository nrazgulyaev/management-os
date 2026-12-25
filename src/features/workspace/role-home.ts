/** What each Management OS role sees first on /dashboard. Pure. */

export type DeskSectionId =
  | "arrivals" | "departures" | "cleaning" | "guests" | "channels" | "conflicts" | "payments" | "unpaid";

export interface RoleHome {
  /** File in /public/os/bands, without the extension. */
  photo: string;
  lead: string;
  /** Today's lists; the first four are also the figures on the photo. */
  sections: DeskSectionId[];
  /** Shown only with the permission. The first allowed one is the main button. */
  actions: { href: string; label: string; permission: string }[];
  /** Low stock and purchase requests instead of today's lists. */
  stock?: boolean;
  /** The portfolio overview follows below. */
  overview?: boolean;
}

const NEW_BOOKING = { href: "/dashboard/bookings/new", label: "New booking", permission: "bookings.write" };
const NEW_TASK = { href: "/dashboard/operations/tasks/new", label: "New task", permission: "operations.assign" };
const CALENDAR = { href: "/dashboard/bookings/calendar", label: "Open calendar", permission: "bookings.read" };

/** First match wins for a person with several roles. */
const HOMES: [role: string, home: RoleHome][] = [
  ["property_manager", {
    photo: "villa-hillside",
    lead: "Who arrives, what is not ready and who is waiting for you.",
    sections: ["arrivals", "departures", "cleaning", "guests", "conflicts", "unpaid", "channels", "payments"],
    actions: [NEW_BOOKING, NEW_TASK],
    overview: true,
  }],
  ["booking_manager", {
    photo: "bali-coast",
    lead: "Double bookings, unpaid stays and channel problems first.",
    sections: ["conflicts", "unpaid", "channels", "guests", "arrivals"],
    actions: [NEW_BOOKING, CALENDAR],
  }],
  ["sales_manager", {
    photo: "bali-coast",
    lead: "Guests waiting for an answer and bookings still to be paid.",
    sections: ["guests", "unpaid", "arrivals"],
    actions: [CALENDAR],
  }],
  ["concierge", {
    photo: "villa-pool",
    lead: "Today's guests, from the first arrival to the last check-out.",
    sections: ["arrivals", "guests", "departures", "unpaid"],
    actions: [NEW_BOOKING, { href: "/dashboard/guest-services/orders", label: "Service orders", permission: "service_request.read" }],
  }],
  ["housekeeping_supervisor", {
    photo: "villa-courtyard",
    lead: "Villas to clean, in the order guests arrive.",
    sections: ["cleaning", "arrivals", "departures"],
    actions: [{ href: "/dashboard/operations/turnovers", label: "Turnover board", permission: "housekeeping.read" }, NEW_TASK],
  }],
  ["security", {
    photo: "villa-pool-2",
    lead: "Who should come in and who should leave today.",
    sections: ["arrivals", "departures"],
    actions: [{ href: "/dashboard/security/events", label: "Security events", permission: "security.read" }],
  }],
  ["finance_manager", {
    photo: "project-aerial",
    lead: "Money that needs a person, then the portfolio.",
    sections: ["unpaid", "payments"],
    actions: [
      { href: "/dashboard/finance/statements", label: "Owner statements", permission: "owner_statement.read" },
      { href: "/dashboard/finance/expenses", label: "Expenses", permission: "finance.read" },
    ],
    overview: true,
  }],
  ["accountant", {
    photo: "project-aerial",
    lead: "Bookings still to be paid, then the portfolio.",
    sections: ["unpaid"],
    actions: [
      { href: "/dashboard/finance/expenses", label: "Expenses", permission: "finance.read" },
      { href: "/dashboard/finance/statements", label: "Owner statements", permission: "owner_statement.read" },
    ],
    overview: true,
  }],
  ["revenue_manager", {
    photo: "bali-coast",
    lead: "Nights sold and the channels they came from.",
    sections: ["channels"],
    actions: [{ href: "/dashboard/pricing", label: "Dynamic pricing", permission: "pricing.read" }, CALENDAR],
    overview: true,
  }],
  ["procurement_manager", {
    photo: "villa-courtyard",
    lead: "What is running out and which requests wait for you.",
    sections: [],
    stock: true,
    actions: [{ href: "/dashboard/procurement/requests/new", label: "New purchase request", permission: "procurement.write" }],
  }],
];

/** Work on the phone, in the field app. */
const FIELD_ROLES = ["housekeeper", "technician"];

/**
 * `"field"` for a person who only does tasks on site, null for the portfolio
 * overview (administrator, director, operations manager).
 */
export function roleHomeFor(roles: readonly string[]): RoleHome | "field" | null {
  if (roles.length === 0) return null;
  if (roles.every((r) => FIELD_ROLES.includes(r))) return "field";
  const known = new Set([...HOMES.map(([r]) => r), ...FIELD_ROLES]);
  if (roles.some((r) => !known.has(r))) return null;
  return HOMES.find(([r]) => roles.includes(r))?.[1] ?? null;
}
