"use server";

import { limitBlockMessage } from "@/lib/billing/entitlements";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { getDb } from "@/lib/db/client";
import { projects, villas } from "@/lib/db/schema/projects";
import { villaAcUnits } from "@/lib/db/schema/owner-agreements";
import { assetTypes } from "@/lib/db/schema/asset-types";
import { recordAuditEvent } from "@/features/audit/services";
import { getCurrentAppUser } from "@/features/auth/current-user";
import { requireOrgId } from "@/features/auth/require-org";
import { canManageEntity } from "@/features/auth/permissions";
import type { ActionResult } from "@/features/projects/actions";
import { readAc, readArea, type AcKind } from "./ac-pure";
import { dbErrorText, isUniqueViolation } from "@/lib/db/errors";

/**
 * Create a villa complex in one shot: a project, then villa TYPES
 * (distinct asset_types), then N villas per type (hotel-style room-type
 * inventory). This is the setup side of the type-based booking model —
 * once a complex has multiple villas of a type, /dashboard/bookings can
 * book "a Garden 2BR" and auto-assign a free unit.
 */

function slugify(s: string): string {
  return (
    s
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 48) || "complex"
  );
}
function codeAbbr(s: string): string {
  const letters = s
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => w[0])
    .join("")
    .replace(/[^A-Za-z0-9]/g, "")
    .toUpperCase();
  return (letters || s.replace(/[^A-Za-z0-9]/g, "").slice(0, 2) || "V").slice(0, 3);
}
function pad(n: number): string {
  return String(n).padStart(2, "0");
}

const villaTypeSchema = z.object({
  name: z.string().min(1, "Type name required"),
  bedrooms: z.coerce.number().int().min(0).max(50).default(0),
  count: z.coerce.number().int().min(1, "At least 1 villa").max(100),
  nightlyRateUsd: z.coerce.number().min(0).optional(),
  /** Square metres of one villa of this type. */
  area: z.string().max(12).default(""),
  /** Air conditioners in one villa of this type. */
  ac: z.record(z.string(), z.string().max(6)).default({}),
});

const complexSchema = z.object({
  name: z.string().min(2, "Complex name required"),
  location: z.string().min(2, "Location required"),
  types: z.array(villaTypeSchema).min(1, "Add at least one villa type"),
});

export async function createComplexAction(
  _prev: ActionResult | null,
  formData: FormData,
): Promise<ActionResult> {
  if (!(await canManageEntity("villa"))) {
    return { ok: false, error: "Not authorised to create villas." };
  }

  // Dynamic type rows don't serialise as flat FormData — the form posts a
  // single JSON `payload` field.
  const raw = formData.get("payload");
  let payloadObj: unknown;
  try {
    payloadObj = JSON.parse(typeof raw === "string" ? raw : "{}");
  } catch {
    return { ok: false, error: "Invalid form payload." };
  }
  const parsed = complexSchema.safeParse(payloadObj);
  if (!parsed.success) {
    return {
      ok: false,
      error: "Please review the complex name, location, and villa types.",
      fieldErrors: parsed.error.flatten().fieldErrors as Record<string, string[]>,
    };
  }

  const d = parsed.data;
  const facts: { area: string | null; ac: { kind: AcKind; units: number }[] }[] = [];
  for (const t of d.types) {
    const area = readArea(t.area);
    if (area === undefined) return { ok: false, error: `${t.name}: enter the area in square metres, for example 185 or 185.5.` };
    const ac = readAc(t.ac);
    if (!ac.ok) return { ok: false, error: `${t.name}. ${ac.error}` };
    facts.push({ area, ac: ac.units });
  }

  const db = getDb();
  if (!db) return { ok: false, error: "Database is not configured." };

  const me = await getCurrentAppUser();
  const organizationId = await requireOrgId();
  const projectBlock = await limitBlockMessage(organizationId, "limit.project_count", {
    action: "createComplexAction",
  });
  if (projectBlock) return { ok: false, error: projectBlock };
  const villaBlock = await limitBlockMessage(organizationId, "limit.villa_count", {
    adding: d.types.reduce((n, t) => n + t.count, 0),
    action: "createComplexAction",
  });
  if (villaBlock) return { ok: false, error: villaBlock };
  const stamp = Date.now().toString(36).slice(-5);
  const projectSlug = `${slugify(d.name)}-${stamp}`;
  const prefix = codeAbbr(d.name);

  let projectId: string;
  let totalVillas = 0;
  try {
    const [proj] = await db
      .insert(projects)
      .values({ organizationId, slug: projectSlug, name: d.name, location: d.location })
      .returning({ id: projects.id });
    projectId = proj.id;

    let typeIdx = 0;
    for (const t of d.types) {
      typeIdx++;
      const [at] = await db
        .insert(assetTypes)
        .values({
          // Owned by this company — a NULL org type is treated as global
          // and would show up in every company's registry.
          organizationId,
          typeKey: `${slugify(t.name)}-${stamp}-${typeIdx}`,
          displayName: t.name,
          assetCategory: "residential",
          isRentable: true,
          isSaleable: true,
        })
        .returning({ id: assetTypes.id });

      const typeLetter = String.fromCharCode(64 + typeIdx); // A, B, C…
      const villaRows = Array.from({ length: t.count }, (_, i) => {
        const n = i + 1;
        return {
          projectId,
          unitCode: `${prefix}-${typeLetter}${pad(n)}`,
          slug: `${projectSlug}-${slugify(t.name)}-${n}`,
          name: `${t.name} ${n}`,
          assetTypeId: at.id,
          status: "ready",
          bedrooms: t.bedrooms,
          builtAreaSqm: facts[typeIdx - 1].area,
          managementModel: "individual",
          currentNightlyRateUsd:
            t.nightlyRateUsd !== undefined ? String(t.nightlyRateUsd) : null,
        };
      });
      const made = await db.insert(villas).values(villaRows).returning({ id: villas.id });
      const { ac } = facts[typeIdx - 1];
      if (ac.length) await db.insert(villaAcUnits).values(made.flatMap((v) => ac.map((a) => ({ ...a, villaId: v.id, organizationId }))));
      totalVillas += t.count;
    }
  } catch (err) {
    const msg = dbErrorText(err);
    return {
      ok: false,
      error: isUniqueViolation(err)
        ? "A code or slug collided — try a slightly different complex name."
        : msg,
    };
  }

  await recordAuditEvent({
    actorUserId: me?.id ?? null,
    action: "complex.create",
    entityType: "project",
    entityId: projectId,
    after: { name: d.name, location: d.location, types: d.types, totalVillas },
  });

  revalidatePath("/dashboard/projects");
  revalidatePath("/dashboard/villas");
  redirect(`/dashboard/projects/${projectSlug}`);
}
