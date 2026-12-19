import "server-only";

import { desc, eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { osDemoRequests } from "@/lib/db/schema/os-demo-requests";
import type { DemoRequestInput } from "./demo-request-schema";

/**
 * os.arconique.com demo / contact requests (migration 0205).
 *
 * TENANCY: os_demo_requests is a PLATFORM-level table — prospective
 * customers of Arconique OS itself, written by an anonymous public form.
 * It holds no tenant data and has no organization_id. Reads are only
 * reachable from /platform/* (super-admin gated by the (platform-app)
 * layout); the status write re-checks super-admin in its server action.
 */

export async function insertDemoRequest(input: DemoRequestInput): Promise<boolean> {
  const db = getDb();
  if (!db) return false;
  await db.insert(osDemoRequests).values({
    kind: input.kind,
    fullName: input.fullName,
    email: input.email,
    company: input.company ?? null,
    phone: input.phone ?? null,
    country: input.country ?? null,
    product: input.product ?? null,
    portfolioSize: input.portfolioSize ?? null,
    preferredTime: input.preferredTime ?? null,
    message: input.message ?? null,
    sourcePath: input.sourcePath ?? null,
    utm: input.utm ?? null,
  });
  return true;
}

export async function listDemoRequests(limit = 200) {
  const db = getDb();
  if (!db) return [];
  return db
    .select()
    .from(osDemoRequests)
    .orderBy(desc(osDemoRequests.createdAt))
    .limit(limit);
}

export const DEMO_REQUEST_STATUSES = ["new", "contacted", "scheduled", "closed"] as const;
export type DemoRequestStatus = (typeof DEMO_REQUEST_STATUSES)[number];

export async function updateDemoRequestStatus(id: string, status: DemoRequestStatus) {
  const db = getDb();
  if (!db) return;
  await db.update(osDemoRequests).set({ status }).where(eq(osDemoRequests.id, id));
}
