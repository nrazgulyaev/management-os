/**
 * os.arconique.com — site map (single source for header, footer, sitemap).
 * See docs/OS-LANDINGS-SITEMAP.md.
 */

export const OS_ROUTES = {
  home: "/",
  management: "/products/management-os",
  development: "/products/development-os",
  ownerPortal: "/products/management-os/owner-portal",
  guestApp: "/products/management-os/guest-experience",
  fieldApp: "/products/management-os/field-app",
  investorPortal: "/products/development-os/investor-portal",
  buyerPortal: "/products/development-os/buyer-portal",
  bundle: "/bundle",
  ai: "/ai",
  pricing: "/pricing",
  demo: "/demo",
  trial: "/signup",
  security: "/security",
  customers: "/customers",
  contact: "/contact",
  login: "/login",
  privacy: "/legal/privacy",
  terms: "/legal/terms",
} as const;

export interface PortalNavItem {
  href: string;
  label: string;
  desc: string;
  product: "Management OS" | "Development OS";
  /** Icon tile background. */
  tone: string;
  glyph: string;
}

export const PORTALS: PortalNavItem[] = [
  { href: OS_ROUTES.ownerPortal, label: "Owner portal", desc: "Statements, bookings and payouts for villa owners", product: "Management OS", tone: "#ECE9C9", glyph: "◐" },
  { href: OS_ROUTES.guestApp, label: "Guest app & direct booking", desc: "Check-in, house guide and commission-free bookings", product: "Management OS", tone: "#C9D3DD", glyph: "◑" },
  { href: OS_ROUTES.fieldApp, label: "Field app", desc: "Turnovers, tasks and stock for your staff", product: "Management OS", tone: "#E3F5EC", glyph: "◒" },
  { href: OS_ROUTES.investorPortal, label: "Investor portal", desc: "Every cost, every share, every payout", product: "Development OS", tone: "#E8EDFF", glyph: "◓" },
  { href: OS_ROUTES.buyerPortal, label: "Buyer portal", desc: "Payment schedule, build progress and documents", product: "Development OS", tone: "#F3E8FF", glyph: "◔" },
];

export const FOOTER_COLUMNS: { title: string; links: { href: string; label: string }[] }[] = [
  {
    title: "Products",
    links: [
      { href: OS_ROUTES.management, label: "Management OS" },
      { href: OS_ROUTES.development, label: "Development OS" },
      { href: OS_ROUTES.bundle, label: "Bundle" },
      { href: OS_ROUTES.ai, label: "AI" },
      { href: OS_ROUTES.pricing, label: "Pricing" },
    ],
  },
  {
    title: "Portals",
    links: PORTALS.map((p) => ({ href: p.href, label: p.label })),
  },
  {
    title: "Company",
    links: [
      { href: OS_ROUTES.customers, label: "Customers" },
      { href: OS_ROUTES.security, label: "Security" },
      { href: OS_ROUTES.demo, label: "Book a demo" },
      { href: OS_ROUTES.contact, label: "Contact" },
    ],
  },
  {
    title: "Legal",
    links: [
      { href: OS_ROUTES.privacy, label: "Privacy" },
      { href: OS_ROUTES.terms, label: "Terms" },
    ],
  },
];
