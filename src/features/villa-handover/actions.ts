"use server";

/**
 * Stage 4 — hand a finished villa from a Development OS company to a
 * Management OS company.
 *
 *   developer admin  → createHandoverAction  (snapshot + owners split, addressed
 *                       to the receiving company's organisation code)
 *   receiving admin  → acceptHandoverAction  (creates project?/villa/owners/
 *                       ownership shares in ITS org) or declineHandoverAction
 *   developer admin  → cancelHandoverAction  (while pending)
 *
 * Tenancy: the acting organisation always comes from requireOrgId(); every
 * handover read/write is filtered by source_organization_id (developer side)
 * or target_organization_id (receiving side). Nothing is written into the
 * receiving company until its own admin accepts.
 */

import { limitBlockMessage } from "@/lib/billing/entitlements";
import { randomBytes } from "node:crypto";
import { revalidatePath } from "next/cache";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { getDb, rowsOf } from "@/lib/db/client";
import { villaHandovers } from "@/lib/db/schema/villa-handovers";
import { organizations } from "@/lib/db/schema/saas";
import { projects, villas } from "@/lib/db/schema/projects";
import { ensureOrgAssetTypeId } from "@/lib/development/server/standard-setup";
import { owners, ownershipShares } from "@/lib/db/schema/ownership";
import { getCurrentUserContext } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { getProductsEnabledForOrg } from "@/features/auth/products-access";
import { recordAuditEvent } from "@/features/audit/services";
import { openPunchForVilla } from "@/lib/development/server/punch-list/punch-queries";
import {
  slugify,
  validateOwnersSplit,
  type HandoverOwner,
  type HandoverPayload,
} from "./handover-pure";

type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string };

async function requireCompanyAdmin(): Promise<
  { ok: true; orgId: string; appUserId: string } | { ok: false; error: string }
> {
  const ctx = await getCurrentUserContext();
  if (!ctx.appUser) return { ok: false, error: "Not signed in." };
  if (!(ctx.isOrgAdmin || ctx.isSuperAdmin)) {
    return { ok: false, error: "Only a company administrator can do this." };
  }
  const orgId = await requireOrgId();
  return { ok: true, orgId, appUserId: ctx.appUser.id };
}

function revalidateAll() {
  revalidatePath("/development-os/handovers");
  revalidatePath("/dashboard/villas/handovers");
  revalidatePath("/dashboard/villas");
  revalidatePath("/dashboard/owners");
}

/** Villa (unit) of the caller's org, with its project. */
async function loadSourceVilla(orgId: string, villaId: string) {
  const db = getDb();
  if (!db) return null;
  const [row] = await db
    .select({
      id: villas.id,
      unitCode: villas.unitCode,
      name: villas.name,
      bedrooms: villas.bedrooms,
      bathrooms: villas.bathrooms,
      builtAreaSqm: villas.builtAreaSqm,
      landAreaSqm: villas.landAreaSqm,
      poolAreaSqm: villas.poolAreaSqm,
      viewType: villas.viewType,
      coordinates: villas.coordinates,
      projectName: projects.name,
      location: projects.location,
    })
    .from(villas)
    .innerJoin(projects, eq(projects.id, villas.projectId))
    .where(and(eq(villas.id, villaId), eq(projects.organizationId, orgId)))
    .limit(1);
  return row ?? null;
}

// ---------------------------------------------------------------------------
// Developer side
// ---------------------------------------------------------------------------

/**
 * Default owners split for a villa: the residual-inventory ownership shares
 * (company share + investors) when recorded, otherwise 100% the developer.
 */
export async function getHandoverDefaultsAction(
  villaId: string,
): Promise<Result<{ owners: HandoverOwner[]; openSnags: { open: number; critical: number; message: string | null } }>> {
  const auth = await requireCompanyAdmin();
  if (!auth.ok) return auth;
  const parsed = z.string().uuid().safeParse(villaId);
  if (!parsed.success) return { ok: false, error: "Invalid villa." };
  const villa = await loadSourceVilla(auth.orgId, parsed.data);
  if (!villa) return { ok: false, error: "Villa not found in your company." };
  const db = getDb()!;
  const [org] = await db
    .select({ name: organizations.name })
    .from(organizations)
    .where(eq(organizations.id, auth.orgId))
    .limit(1);
  const companyName = org?.name ?? "Developer";

  const res = await db.execute(sql`
    SELECT s.arconique_share AS company,
           s.ownership_percentage::float8 AS pct,
           i.legal_name AS investor_name,
           c.email AS email
      FROM residual_inventory_units r
      JOIN projects p ON p.id = r.project_id AND p.organization_id = ${auth.orgId}
      JOIN residual_unit_ownership_shares s ON s.residual_unit_id = r.id
      LEFT JOIN investors i ON i.id = s.investor_id AND i.organization_id = ${auth.orgId}
      LEFT JOIN contacts c ON c.id = i.contact_id
     WHERE r.unit_id = ${villa.id}
     ORDER BY s.arconique_share DESC, s.ownership_percentage DESC
  `);
  const rows = rowsOf<{ company: boolean; pct: number; investor_name: string | null; email: string | null }>(res);
  const list: HandoverOwner[] = rows.map((r) =>
    r.company
      ? { displayName: companyName, type: "company", email: null, sharePercent: Number(r.pct) }
      : {
          displayName: r.investor_name ?? "Investor",
          type: "individual",
          email: r.email ? r.email.toLowerCase() : null,
          sharePercent: Number(r.pct),
        },
  );
  const gate = await openPunchForVilla(auth.orgId, villa.id);
  return {
    ok: true,
    openSnags: { open: gate.open, critical: gate.critical, message: gate.message },
    owners: list.length > 0 ? list : [{ displayName: companyName, type: "company", email: null, sharePercent: 100 }],
  };
}

const ownerSchema = z.object({
  displayName: z.string().trim().min(1).max(200),
  type: z.enum(["individual", "company"]),
  email: z
    .string()
    .trim()
    .max(255)
    .transform((v) => (v ? v.toLowerCase() : null))
    .pipe(z.string().email().nullable())
    .nullable()
    .optional()
    .transform((v) => v ?? null),
  sharePercent: z.coerce.number(),
});

const createSchema = z.object({
  villaId: z.string().uuid(),
  targetOrganizationCode: z.string().trim().min(1).max(100),
  owners: z.array(ownerSchema).min(1).max(20),
  note: z.string().trim().max(1000).optional(),
  /** Punch-list gate: required to hand over a unit that still has open snags. */
  acknowledgeOpenSnags: z.boolean().optional(),
});

export async function createHandoverAction(
  input: z.input<typeof createSchema>,
): Promise<Result<{ id: string }>> {
  const auth = await requireCompanyAdmin();
  if (!auth.ok) return auth;
  const parsed = createSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid input." };
  const data = parsed.data;
  const splitError = validateOwnersSplit(data.owners);
  if (splitError) return { ok: false, error: splitError };

  const myProducts = await getProductsEnabledForOrg(auth.orgId);
  if (!myProducts?.includes("dev")) {
    return { ok: false, error: "Handovers are sent from a Development OS company." };
  }
  const villa = await loadSourceVilla(auth.orgId, data.villaId);
  if (!villa) return { ok: false, error: "Villa not found in your company." };

  const gate = await openPunchForVilla(auth.orgId, villa.id);
  if (gate.open > 0 && !data.acknowledgeOpenSnags) {
    return { ok: false, error: `${gate.message}. Close them or confirm you are handing over with open snags.` };
  }

  const db = getDb();
  if (!db) return { ok: false, error: "Database is not configured." };
  const [target] = await db
    .select({ id: organizations.id })
    .from(organizations)
    .where(eq(organizations.organizationCode, data.targetOrganizationCode.toUpperCase()))
    .limit(1);
  const targetProducts = target ? await getProductsEnabledForOrg(target.id) : null;
  // One message for "no such code" and "not a management company" — the
  // code space of other tenants is not enumerable from here.
  if (!target || target.id === auth.orgId || !targetProducts?.includes("mgmt")) {
    return { ok: false, error: "No Management OS company with that code." };
  }

  const payload: HandoverPayload = {
    villa: {
      unitCode: villa.unitCode,
      name: villa.name,
      projectName: villa.projectName,
      location: villa.location,
      bedrooms: villa.bedrooms,
      bathrooms: villa.bathrooms,
      builtAreaSqm: villa.builtAreaSqm,
      landAreaSqm: villa.landAreaSqm,
      poolAreaSqm: villa.poolAreaSqm,
      viewType: villa.viewType,
      coordinates: villa.coordinates ?? null,
    },
    owners: data.owners,
  };

  let id: string;
  try {
    const [row] = await db
      .insert(villaHandovers)
      .values({
        sourceOrganizationId: auth.orgId,
        sourceVillaId: villa.id,
        targetOrganizationId: target.id,
        status: "pending",
        payload,
        note: data.note || null,
        createdByAppUserId: auth.appUserId,
      })
      .returning({ id: villaHandovers.id });
    id = row.id;
  } catch {
    return { ok: false, error: "This villa already has an open handover." };
  }

  await recordAuditEvent({
    actorUserId: auth.appUserId,
    action: "villa.handover.created",
    entityType: "villa_handover",
    entityId: id,
    after: { source_villa_id: villa.id, target_organization_id: target.id, owners: data.owners, open_snags_at_handover: gate.open, open_snags_acknowledged: gate.open > 0 },
  });
  revalidateAll();
  return { ok: true, id };
}

export async function cancelHandoverAction(id: string): Promise<Result> {
  const auth = await requireCompanyAdmin();
  if (!auth.ok) return auth;
  if (!z.string().uuid().safeParse(id).success) return { ok: false, error: "Invalid handover." };
  const db = getDb();
  if (!db) return { ok: false, error: "Database is not configured." };
  const updated = await db
    .update(villaHandovers)
    .set({ status: "cancelled", decidedAt: new Date(), decidedByAppUserId: auth.appUserId, updatedAt: new Date() })
    .where(
      and(
        eq(villaHandovers.id, id),
        eq(villaHandovers.sourceOrganizationId, auth.orgId),
        eq(villaHandovers.status, "pending"),
      ),
    )
    .returning({ id: villaHandovers.id });
  if (updated.length === 0) return { ok: false, error: "Handover not found or no longer pending." };
  await recordAuditEvent({
    actorUserId: auth.appUserId,
    action: "villa.handover.cancelled",
    entityType: "villa_handover",
    entityId: id,
  });
  revalidateAll();
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Receiving (management) side
// ---------------------------------------------------------------------------

const acceptSchema = z.object({
  id: z.string().uuid(),
  /** Existing project of the receiving company, or null → create one. */
  projectId: z.string().uuid().nullable(),
  newProjectName: z.string().trim().max(200).optional(),
});

export async function acceptHandoverAction(
  input: z.input<typeof acceptSchema>,
): Promise<Result<{ villaId: string }>> {
  const auth = await requireCompanyAdmin();
  if (!auth.ok) return auth;
  const parsed = acceptSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Invalid input." };
  const data = parsed.data;
  const db = getDb();
  if (!db) return { ok: false, error: "Database is not configured." };

  const myProducts = await getProductsEnabledForOrg(auth.orgId);
  if (!myProducts?.includes("mgmt")) {
    return { ok: false, error: "Handovers are accepted by a Management OS company." };
  }

  // Plan limits: accepting adds one villa (and a project when none chosen).
  if (!data.projectId) {
    const pb = await limitBlockMessage(auth.orgId, "limit.project_count", {
      action: "acceptHandoverAction",
    });
    if (pb) return { ok: false, error: pb };
  }
  const vb = await limitBlockMessage(auth.orgId, "limit.villa_count", {
    action: "acceptHandoverAction",
  });
  if (vb) return { ok: false, error: vb };

  // The accepting company's OWN 'villa' type (created on first use).
  const villaTypeId = await ensureOrgAssetTypeId(db, auth.orgId, "villa");
  if (!villaTypeId) return { ok: false, error: "Could not resolve the 'villa' asset type." };

  try {
    const villaId = await db.transaction(async (tx) => {
      // Lock the handover row: it must be pending AND addressed to us.
      const [h] = await tx
        .select()
        .from(villaHandovers)
        .where(
          and(
            eq(villaHandovers.id, data.id),
            eq(villaHandovers.targetOrganizationId, auth.orgId),
            eq(villaHandovers.status, "pending"),
          ),
        )
        .for("update")
        .limit(1);
      if (!h) throw new UserError("Handover not found or no longer pending.");
      const payload = h.payload as HandoverPayload;
      const splitError = validateOwnersSplit(payload.owners);
      if (splitError) throw new UserError(splitError);

      // 1) Project in OUR org — existing (verified) or new.
      let projectId: string;
      if (data.projectId) {
        const [p] = await tx
          .select({ id: projects.id })
          .from(projects)
          .where(and(eq(projects.id, data.projectId), eq(projects.organizationId, auth.orgId)))
          .limit(1);
        if (!p) throw new UserError("Project not found in your company.");
        projectId = p.id;
      } else {
        const name = (data.newProjectName || payload.villa.projectName || "Handed-over villas").trim();
        const [p] = await tx
          .insert(projects)
          .values({
            organizationId: auth.orgId,
            slug: `${slugify(name)}-${randomBytes(3).toString("hex")}`,
            name,
            location: payload.villa.location || "—",
            status: "active",
            managementStatus: "onboarding",
          })
          .returning({ id: projects.id });
        projectId = p.id;
      }

      // 2) Villa — unit code unique within the project.
      let unitCode = payload.villa.unitCode;
      for (let n = 2; n < 50; n++) {
        const [clash] = await tx
          .select({ id: villas.id })
          .from(villas)
          .where(and(eq(villas.projectId, projectId), eq(villas.unitCode, unitCode)))
          .limit(1);
        if (!clash) break;
        unitCode = `${payload.villa.unitCode}-${n}`;
      }
      const [v] = await tx
        .insert(villas)
        .values({
          projectId,
          unitCode,
          slug: slugify(`${payload.villa.projectName}-${unitCode}`),
          name: payload.villa.name,
          assetTypeId: villaTypeId,
          status: "ready",
          bedrooms: payload.villa.bedrooms ?? 0,
          bathrooms: payload.villa.bathrooms,
          builtAreaSqm: payload.villa.builtAreaSqm,
          landAreaSqm: payload.villa.landAreaSqm,
          poolAreaSqm: payload.villa.poolAreaSqm,
          viewType: payload.villa.viewType,
          coordinates: payload.villa.coordinates ?? null,
          managementModel: "individual",
        })
        .returning({ id: villas.id });

      // 3) Owners (reuse an existing owner of OUR org with the same email)
      //    and their ownership shares.
      const today = new Date().toISOString().slice(0, 10);
      for (const o of payload.owners) {
        let ownerId: string | null = null;
        if (o.email) {
          const [existing] = await tx
            .select({ id: owners.id })
            .from(owners)
            .where(and(eq(owners.organizationId, auth.orgId), sql`lower(${owners.email}) = ${o.email.toLowerCase()}`))
            .limit(1);
          ownerId = existing?.id ?? null;
        }
        if (!ownerId) {
          const [created] = await tx
            .insert(owners)
            .values({
              organizationId: auth.orgId,
              type: o.type,
              displayName: o.displayName,
              email: o.email,
              status: "onboarding",
            })
            .returning({ id: owners.id });
          ownerId = created.id;
        }
        await tx.insert(ownershipShares).values({
          organizationId: auth.orgId,
          ownerId,
          villaId: v.id,
          sharePercent: String(o.sharePercent),
          model: "individual",
          startsOn: today,
          status: "active",
        });
      }

      // 4) Close the handover.
      await tx
        .update(villaHandovers)
        .set({
          status: "accepted",
          decidedAt: new Date(),
          decidedByAppUserId: auth.appUserId,
          targetProjectId: projectId,
          targetVillaId: v.id,
          updatedAt: new Date(),
        })
        .where(eq(villaHandovers.id, h.id));

      // 5) Developer-side bookkeeping, keyed strictly on the handover's own
      //    source villa: construction status + residual inventory status.
      await tx.execute(sql`
        UPDATE unit_development_meta SET construction_status = 'handed_over', updated_at = now()
         WHERE villa_id = ${h.sourceVillaId}
      `);
      await tx.execute(sql`
        UPDATE residual_inventory_units
           SET status = 'transferred_to_management', transferred_to_management_at = now(), updated_at = now()
         WHERE unit_id = ${h.sourceVillaId} AND status IN ('unsold', 'held')
      `);
      return v.id;
    });

    await recordAuditEvent({
      actorUserId: auth.appUserId,
      action: "villa.handover.accepted",
      entityType: "villa_handover",
      entityId: data.id,
      after: { target_villa_id: villaId },
    });
    revalidateAll();
    return { ok: true, villaId };
  } catch (err) {
    if (err instanceof UserError) return { ok: false, error: err.message };
    return { ok: false, error: "Could not accept the handover. Nothing was changed — try again." };
  }
}

const declineSchema = z.object({
  id: z.string().uuid(),
  note: z.string().trim().max(1000).optional(),
});

export async function declineHandoverAction(input: z.input<typeof declineSchema>): Promise<Result> {
  const auth = await requireCompanyAdmin();
  if (!auth.ok) return auth;
  const parsed = declineSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Invalid input." };
  const db = getDb();
  if (!db) return { ok: false, error: "Database is not configured." };
  const updated = await db
    .update(villaHandovers)
    .set({
      status: "declined",
      decisionNote: parsed.data.note || null,
      decidedAt: new Date(),
      decidedByAppUserId: auth.appUserId,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(villaHandovers.id, parsed.data.id),
        eq(villaHandovers.targetOrganizationId, auth.orgId),
        eq(villaHandovers.status, "pending"),
      ),
    )
    .returning({ id: villaHandovers.id });
  if (updated.length === 0) return { ok: false, error: "Handover not found or no longer pending." };
  await recordAuditEvent({
    actorUserId: auth.appUserId,
    action: "villa.handover.declined",
    entityType: "villa_handover",
    entityId: parsed.data.id,
  });
  revalidateAll();
  return { ok: true };
}

class UserError extends Error {}
