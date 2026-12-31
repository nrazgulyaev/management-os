/**
 * os.arconique.com — site map (single source for header, footer, sitemap).
 * See docs/OS-LANDINGS-SITEMAP.md.
 */

import { developmentUrl, managementUrl } from "@/lib/marketing/cross-product-links";
import { PLATFORM_HOSTS } from "@/lib/platform-hosts";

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

export type OsProduct = "mgmt" | "dev" | "both";

/** Trial sign-up with the system already chosen. */
export const trialHref = (product?: OsProduct) =>
  product ? `${OS_ROUTES.trial}?product=${product}` : OS_ROUTES.trial;

const DEMO_PRODUCT = { mgmt: "management", dev: "development", both: "bundle" } as const;

/** Demo form with the system already chosen. */
export const demoHref = (product?: OsProduct) =>
  product ? `${OS_ROUTES.demo}?product=${DEMO_PRODUCT[product]}` : OS_ROUTES.demo;

/**
 * Where people sign in. The website has no accounts: each system signs in on
 * its own address. Plain <a> only, these are other origins.
 */
export const SIGN_IN = [
  {
    key: "mgmt",
    name: "Management OS",
    who: "Villa management teams and villa owners",
    host: PLATFORM_HOSTS.management,
    href: managementUrl("/login"),
    portals: [{ label: "Villa owner", href: managementUrl("/login?next=/owner") }],
  },
  {
    key: "dev",
    name: "Development OS",
    who: "Developers, investors and buyers",
    host: PLATFORM_HOSTS.development,
    href: developmentUrl("/login"),
    portals: [
      { label: "Investor", href: developmentUrl("/login?next=/investor-portal") },
      { label: "Buyer", href: developmentUrl("/login?next=/buyer-portal") },
    ],
  },
] as const;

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
      { href: OS_ROUTES.login, label: "Log in" },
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
