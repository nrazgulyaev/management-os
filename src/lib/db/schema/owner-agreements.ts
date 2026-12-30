/** Agreements with villa owners and the air conditioners of a villa (migration 0300). */
import { date, index, jsonb, numeric, pgTable, primaryKey, smallint, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";
import type { AcKind } from "@/features/villas/ac-pure";
import type { AgreementTerms } from "@/features/owner-agreements/pure";
import { documents } from "./documents";
import { appUsers } from "./identity";
import { owners } from "./ownership";
import { villas } from "./projects";
import { organizations } from "./saas";

const org = () => uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" });
const by = (column: string) => uuid(column).references(() => appUsers.id, { onDelete: "set null" });
const at = (column: string) => timestamp(column, { withTimezone: true });

/** No row for a villa = nobody has counted them yet, not zero. */
export const villaAcUnits = pgTable(
  "villa_ac_units",
  {
    villaId: uuid("villa_id").notNull().references(() => villas.id, { onDelete: "cascade" }),
    kind: text("kind").$type<AcKind>().notNull(),
    units: smallint("units").notNull(),
    organizationId: org(),
    updatedAt: at("updated_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.villaId, t.kind] }), index("villa_ac_units_org_idx").on(t.organizationId)],
);

export const ownerAgreements = pgTable(
  "owner_agreements",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: org(),
    ownerId: uuid("owner_id").notNull().references(() => owners.id, { onDelete: "restrict" }),
    number: text("number").notNull(),
    status: text("status").$type<"draft" | "sent" | "confirmed">().notNull().default("draft"),
    startsOn: date("starts_on").notNull(),
    endsOn: date("ends_on"),
    noticeDays: smallint("notice_days"),
    /** Fraction, 0.2000 = 20%. */
    feePct: numeric("fee_pct", { precision: 6, scale: 4 }).notNull(),
    freeNights: smallint("free_nights"),
    included: text("included"),
    special: text("special"),
    documentId: uuid("document_id").references(() => documents.id, { onDelete: "restrict" }),
    documentSha256: text("document_sha256"),
    /** Frozen when the agreement is sent. */
    terms: jsonb("terms").$type<AgreementTerms>(),
    termsHash: text("terms_hash"),
    sentAt: at("sent_at"),
    sentBy: by("sent_by"),
    confirmedAt: at("confirmed_at"),
    confirmedVia: text("confirmed_via").$type<"cabinet" | "paper">(),
    confirmedName: text("confirmed_name"),
    confirmedBy: by("confirmed_by"),
    signedOn: date("signed_on"),
    confirmedIp: text("confirmed_ip"),
    confirmedUserAgent: text("confirmed_user_agent"),
    terminatedOn: date("terminated_on"),
    terminationReason: text("termination_reason"),
    createdBy: by("created_by"),
    createdAt: at("created_at").notNull().defaultNow(),
    updatedAt: at("updated_at").notNull().defaultNow(),
  },
  (t) => [unique().on(t.organizationId, t.number), index("owner_agreements_owner_idx").on(t.ownerId, t.status)],
);

export const ownerAgreementVillas = pgTable(
  "owner_agreement_villas",
  {
    agreementId: uuid("agreement_id").notNull().references(() => ownerAgreements.id, { onDelete: "cascade" }),
    villaId: uuid("villa_id").notNull().references(() => villas.id, { onDelete: "restrict" }),
  },
  (t) => [primaryKey({ columns: [t.agreementId, t.villaId] }), index("owner_agreement_villas_villa_idx").on(t.villaId)],
);
