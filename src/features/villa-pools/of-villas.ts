import "server-only";
import { requireOrgId } from "@/features/auth/require-org";
import { baliDate } from "@/lib/stay-dates";
import { listVillaPools } from "./queries";
import type { VillaPool } from "./pure";

/** The rental pool each villa is in today. Every villa asked for is in the answer, null when it earns on its own. */
export async function poolsOfVillas(villaIds: string[]): Promise<Map<string, VillaPool | null>> {
  const pools = await listVillaPools(await requireOrgId(), villaIds, baliDate());
  const found = new Map(pools.map((p) => [p.villaId, { name: p.poolName, others: p.villas - 1 }]));
  return new Map(villaIds.map((id) => [id, found.get(id) ?? null]));
}
