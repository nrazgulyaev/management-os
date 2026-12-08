"use server";

import { dbErrorText } from "@/lib/db/errors";
import { revalidatePath } from "next/cache";
import { getCurrentAppUser } from "@/features/auth/current-user";
import { requirePermission } from "@/features/auth/permissions";
import { ensureDefaultJobDefinitions } from "./services";
import type { ActionResult } from "@/features/projects/actions";
import { executeJob, KNOWN_JOBS, runJobSchema } from "./execute";

// The dispatcher itself (executeJob / executeAllJobs) lives in the
// server-only ./execute module — never export it from this RPC file.

export async function runJobManuallyAction(
  _prev: ActionResult | null,
  formData: FormData,
): Promise<ActionResult & { jobRunId?: string | null; status?: string; summary?: string }> {
  await requirePermission("jobs.run");
  const parsed = runJobSchema.safeParse(Object.fromEntries(formData.entries()));
  if (!parsed.success) return { ok: false, error: "Missing jobKey." };
  if (!KNOWN_JOBS.has(parsed.data.jobKey)) {
    return { ok: false, error: `Unknown job: ${parsed.data.jobKey}` };
  }

  const me = await getCurrentAppUser();
  try {
    const { jobRunId, outcome } = await executeJob(
      parsed.data.jobKey,
      "manual",
      me?.id ?? null,
    );
    revalidatePath("/dashboard/jobs");
    revalidatePath("/dashboard/jobs/runs");
    return {
      ok: true,
      jobRunId,
      status: outcome.status,
      summary: outcome.summary,
    };
  } catch (e) {
    const message = dbErrorText(e); // underlying cause, not drizzle's "Failed query: …" wrapper
    return { ok: false, error: message };
  }
}

export async function seedDefaultJobDefinitionsAction(
  _prev: ActionResult | null,
  _formData: FormData,
): Promise<ActionResult & { inserted?: number }> {
  await requirePermission("jobs.manage");
  const inserted = await ensureDefaultJobDefinitions();
  revalidatePath("/dashboard/jobs");
  return { ok: true, inserted };
}
