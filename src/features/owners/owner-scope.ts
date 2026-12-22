import "server-only";

/** An owner without a stamp belongs to the company whose villa they hold. */

import type { SQL } from "drizzle-orm";
import { owners } from "@/lib/db/schema/ownership";
import { orgOfOwner, ownedRow } from "@/lib/tenancy/row-owner";

export const ownerOwnedByOrg = (organizationId: string): SQL =>
  ownedRow(owners.organizationId, organizationId, orgOfOwner(owners.id));
