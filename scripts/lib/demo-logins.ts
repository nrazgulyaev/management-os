/** Stage 5 — read-only demo logins of "Arconique DEMO" (one product each). */

export interface DemoLogin {
  email: string;
  fullName: string;
  product: "mgmt" | "dev";
  internalRole: string | null;
  cabinetRole: string | null;
  label: string;
}

export const DEMO_LOGINS: DemoLogin[] = [
  // Management OS
  { email: "director@demo.arconique.com", fullName: "Demo Director", product: "mgmt", internalRole: "director", cabinetRole: null, label: "Director" },
  { email: "villa-manager@demo.arconique.com", fullName: "Demo Villa Manager", product: "mgmt", internalRole: "property_manager", cabinetRole: null, label: "Villa manager" },
  { email: "reservations@demo.arconique.com", fullName: "Demo Reservations", product: "mgmt", internalRole: "booking_manager", cabinetRole: null, label: "Reservations manager" },
  { email: "front-desk@demo.arconique.com", fullName: "Demo Front Desk", product: "mgmt", internalRole: "concierge", cabinetRole: null, label: "Reception / guest relations" },
  { email: "housekeeping@demo.arconique.com", fullName: "Demo Housekeeping", product: "mgmt", internalRole: "housekeeping_supervisor", cabinetRole: null, label: "Housekeeping supervisor" },
  { email: "finance@demo.arconique.com", fullName: "Demo Finance", product: "mgmt", internalRole: "finance_manager", cabinetRole: null, label: "Finance manager" },
  // Development OS
  { email: "ceo@demo.arconique.com", fullName: "Demo CEO", product: "dev", internalRole: null, cabinetRole: "executive_ceo", label: "CEO / executive" },
  { email: "project-manager@demo.arconique.com", fullName: "Demo Project Manager", product: "dev", internalRole: null, cabinetRole: "project_manager", label: "Project manager" },
  { email: "site@demo.arconique.com", fullName: "Demo Site Supervisor", product: "dev", internalRole: null, cabinetRole: "site_supervisor", label: "Site supervisor" },
  { email: "qs@demo.arconique.com", fullName: "Demo Quantity Surveyor", product: "dev", internalRole: null, cabinetRole: "qs_analyst", label: "Quantity surveyor" },
  { email: "cfo@demo.arconique.com", fullName: "Demo CFO", product: "dev", internalRole: null, cabinetRole: "cfo_accountant", label: "CFO / accountant" },
  { email: "sales@demo.arconique.com", fullName: "Demo Sales", product: "dev", internalRole: null, cabinetRole: "sales_manager", label: "Sales manager" },
];
