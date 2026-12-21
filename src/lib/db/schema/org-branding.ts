import { boolean, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { organizations } from "./saas";

/**
 * White-label branding for external surfaces (migration 0242). One row per org;
 * no row = the default Arconique look. Never read for internal Mgmt/Dev OS chrome.
 */
export const orgBranding = pgTable(
  "org_branding",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    displayName: text("display_name"),
    logoUrl: text("logo_url"),
    logoStoragePath: text("logo_storage_path"),
    logoMime: text("logo_mime"),
    accentHex: text("accent_hex"),
    supportEmail: text("support_email"),
    supportPhone: text("support_phone"),
    legalName: text("legal_name"),
    showPoweredBy: boolean("show_powered_by").notNull().default(true),
    updatedByUserId: uuid("updated_by_user_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("org_branding_org_uidx").on(t.organizationId)],
);
