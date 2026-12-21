import { boolean, index, integer, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { appUsers } from "./identity";
import { documents } from "./documents";
import { investors } from "./investor-capital";
import { capitalRaiseProspects } from "./capital-raise";
import { projects } from "./projects";
import { organizations } from "./saas";

/** Migration 0232 — investor data rooms: folders, linked documents, grants (+NDA), view log. */
export const dataRooms = pgTable(
  "data_rooms",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "restrict" }),
    projectId: uuid("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    description: text("description"),
    ndaRequired: boolean("nda_required").notNull().default(true),
    ndaText: text("nda_text").notNull(),
    watermark: boolean("watermark").notNull().default(true),
    /** active | archived */
    status: text("status").notNull().default("active"),
    createdBy: uuid("created_by").references(() => appUsers.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("data_rooms_org_project_idx").on(t.organizationId, t.projectId)],
);

export const dataRoomFolders = pgTable(
  "data_room_folders",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "restrict" }),
    roomId: uuid("room_id").notNull().references(() => dataRooms.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("data_room_folders_room_idx").on(t.roomId, t.sortOrder)],
);

export const dataRoomDocuments = pgTable("data_room_documents", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "restrict" }),
  roomId: uuid("room_id").notNull().references(() => dataRooms.id, { onDelete: "cascade" }),
  folderId: uuid("folder_id").references(() => dataRoomFolders.id, { onDelete: "set null" }),
  documentId: uuid("document_id").notNull().references(() => documents.id, { onDelete: "cascade" }),
  addedBy: uuid("added_by").references(() => appUsers.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const dataRoomGrants = pgTable(
  "data_room_grants",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "restrict" }),
    roomId: uuid("room_id").notNull().references(() => dataRooms.id, { onDelete: "cascade" }),
    investorId: uuid("investor_id").references(() => investors.id, { onDelete: "cascade" }),
    prospectId: uuid("prospect_id").references(() => capitalRaiseProspects.id, { onDelete: "cascade" }),
    label: text("label").notNull(),
    tokenHash: text("token_hash"),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    revokedBy: uuid("revoked_by").references(() => appUsers.id, { onDelete: "set null" }),
    ndaAcceptedAt: timestamp("nda_accepted_at", { withTimezone: true }),
    ndaSignedName: text("nda_signed_name"),
    ndaTextHash: text("nda_text_hash"),
    ndaIp: text("nda_ip"),
    ndaUserAgent: text("nda_user_agent"),
    createdBy: uuid("created_by").references(() => appUsers.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("data_room_grants_room_idx").on(t.roomId)],
);

export const dataRoomViews = pgTable(
  "data_room_views",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "restrict" }),
    roomId: uuid("room_id").notNull().references(() => dataRooms.id, { onDelete: "cascade" }),
    grantId: uuid("grant_id").notNull().references(() => dataRoomGrants.id, { onDelete: "cascade" }),
    documentId: uuid("document_id").references(() => documents.id, { onDelete: "set null" }),
    /** open | download | room_open */
    action: text("action").notNull(),
    viewerLabel: text("viewer_label").notNull(),
    ip: text("ip"),
    userAgent: text("user_agent"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("data_room_views_room_idx").on(t.roomId, t.createdAt)],
);
