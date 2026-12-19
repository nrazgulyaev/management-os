"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireSuperAdmin } from "@/features/auth/require-super-admin";
import {
  DEMO_REQUEST_STATUSES,
  updateDemoRequestStatus,
} from "@/lib/os-site/demo-requests";

/**
 * Super-admin status update for os.arconique.com demo requests.
 * Re-checks super_admin (server actions are RPC endpoints; the layout gate
 * alone is not enough). Platform-level data — deliberately not org-scoped.
 */
const schema = z.object({
  id: z.string().uuid(),
  status: z.enum(DEMO_REQUEST_STATUSES),
});

export async function setDemoRequestStatusAction(formData: FormData): Promise<void> {
  await requireSuperAdmin();
  const parsed = schema.safeParse({
    id: formData.get("id"),
    status: formData.get("status"),
  });
  if (!parsed.success) return;
  await updateDemoRequestStatus(parsed.data.id, parsed.data.status);
  revalidatePath("/platform/demo-requests");
}
