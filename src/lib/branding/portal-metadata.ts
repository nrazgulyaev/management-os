import "server-only";

import type { Metadata } from "next";
import type { OrgBrand } from "./branding-pure";

/**
 * Tab title of an external page that names the product. Unbranded: the same
 * string as before (root title template still applies). Branded: the org's
 * name, with the root "… · Arconique Management OS" template bypassed.
 */
export function brandedPageTitle(brand: OrgBrand, title: (name: string) => string): Metadata {
  return brand.isCustom ? { title: { absolute: title(brand.displayName) } } : { title: title("Arconique") };
}

/** Route-group layout metadata: branded orgs get their own title template. */
export function brandedLayoutMetadata(brand: OrgBrand, fallback: Metadata, suffix: string): Metadata {
  if (!brand.isCustom) return fallback;
  const name = `${brand.displayName}${suffix ? ` ${suffix}` : ""}`;
  return { title: { template: `%s · ${brand.displayName}`, default: name }, description: name };
}
