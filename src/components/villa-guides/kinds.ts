/** Words for what a villa guide holds. Shared by the pages and the forms. */
export const PAGES = {
  check_in: "How to arrive",
  house_rules: "House rules",
  amenities: "What the villa has",
  appliances: "How things work",
  transport: "Getting around",
  general: "Good to know",
  wifi: "Wi-Fi help",
  neighborhood: "The area",
  emergency: "In an emergency",
  offline_pdf: "Guide to print",
} as const;

export const CONTACTS = {
  manager: "Manager",
  concierge: "Concierge",
  security: "Security",
  maintenance: "Repairs",
  driver: "Driver",
  emergency: "Ambulance",
  hospital: "Hospital",
  police: "Police",
  fire: "Fire service",
  other: "Other",
} as const;

export const PLACES = {
  restaurant: "Restaurants",
  cafe: "Cafes",
  beach: "Beaches",
  attraction: "Places to see",
  spa: "Spa",
  gym: "Gyms",
  nightlife: "Evenings out",
  supermarket: "Food shops",
  pharmacy: "Pharmacies",
  hospital: "Hospitals",
  coworking: "Places to work",
  transport: "Transport",
  other: "Other",
} as const;

export const wordOf = (words: Record<string, string>, key: string) => words[key] ?? "Other";

/** Something is written for one villa or for every villa of a complex. */
export interface Anchor {
  villaId: string | null;
  projectId: string | null;
}
export interface Where {
  id: string;
  label: string;
  /** For one villa: its complex. */
  projectId?: string;
}
