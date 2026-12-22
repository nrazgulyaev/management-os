"use server";

import { limitBlockMessage } from "@/lib/billing/entitlements";
import { dbErrorText } from "@/lib/db/errors";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getDb } from "@/lib/db/client";
import { projects } from "@/lib/db/schema/projects";
import {
  developmentProjectMeta,
  projectPhases,
} from "@/lib/db/schema/development";
import { DEVELOPMENT_APP_PATH } from "@/lib/development/constants";
import { requireOrgId } from "@/features/auth/require-org";
import { userFacing } from "@/lib/errors/user-error-pure";
import { requireOrgStaff } from "@/features/auth/require-staff";

const createProjectSchema = z.object({
  name: z.string().min(2).max(120),
  location: z.string().min(2).max(120),
  acquisitionMode: z.enum([
    "leasehold",
    "freehold",
    "joint_venture",
    "mixed",
  ]),
  landAreaSqm: z.coerce.number().positive().optional(),
});

function slugify(input: string): string {
  return input
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
}

export type CreateProjectResult =
  | { ok: true; slug: string }
  | { ok: false; error: string; fieldErrors?: Record<string, string[]> };

/**
 * Stage 2.1 minimal "create project" action.
 *
 * Inserts a row into `projects` (with `status='planning'`) plus the
 * `developmentProjectMeta` extension and a `land_sourcing` phase pre-seeded
 * to `in_progress`. The full project setup wizard ships in 2.2.
 */
export async function createDevelopmentProject(
  formData: FormData,
): Promise<CreateProjectResult> {
  return userFacing(async () => {
  await requireOrgStaff();
  const parsed = createProjectSchema.safeParse({
    name: formData.get("name"),
    location: formData.get("location"),
    acquisitionMode: formData.get("acquisitionMode"),
    landAreaSqm: formData.get("landAreaSqm") || undefined,
  });

  if (!parsed.success) {
    return {
      ok: false,
      error: "Invalid input.",
      fieldErrors: parsed.error.flatten().fieldErrors,
    };
  }

  const db = getDb();
  if (!db) {
    return {
      ok: false,
      error:
        "Database is not configured in this environment. New projects cannot be created until DATABASE_URL is set.",
    };
  }

  // projects.slug is unique across the whole platform and part of the URL: a
  // name that is taken (or has no latin letters) gets a suffix, not an error.
  const base = slugify(parsed.data.name) || "project";
  // HF-5: scope inserts to caller's org so projectPhases (multi-tenant)
  // gets a valid organization_id.
  const organizationId = await requireOrgId();
  const planBlock = await limitBlockMessage(organizationId, "limit.project_count", {
    action: "createDevelopmentProject",
  });
  if (planBlock) return { ok: false, error: planBlock } as CreateProjectResult;

  try {
    const values = {
      organizationId,
      name: parsed.data.name,
      location: parsed.data.location,
      status: "planning" as const,
      managementStatus: "onboarding" as const,
    };
    let project: { id: string; slug: string } | undefined;
    for (let attempt = 0; !project && attempt < 3; attempt += 1) {
      const slug =
        attempt === 0 && !["project", "create", "new", "export"].includes(base)
          ? base
          : `${base}-${crypto.randomUUID().slice(0, 6)}`;
      [project] = await db
        .insert(projects)
        .values({ ...values, slug })
        .onConflictDoNothing({ target: projects.slug })
        .returning({ id: projects.id, slug: projects.slug });
    }
    if (!project) throw new Error("Could not reserve a project address. Try again.");

    await db.insert(developmentProjectMeta).values({
      projectId: project.id,
      acquisitionMode: parsed.data.acquisitionMode,
      landAreaSqm: parsed.data.landAreaSqm
        ? String(parsed.data.landAreaSqm)
        : null,
    });

    await db.insert(projectPhases).values({
      organizationId,
      projectId: project.id,
      phaseType: "land_sourcing",
      status: "in_progress",
      actualStartDate: new Date().toISOString().slice(0, 10),
    });

    revalidatePath(`${DEVELOPMENT_APP_PATH}/projects`);
    revalidatePath(DEVELOPMENT_APP_PATH);

    return { ok: true, slug: project.slug };
  } catch (err) {
    return { ok: false, error: dbErrorText(err) };
  }
});
}
