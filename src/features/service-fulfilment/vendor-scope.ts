import "server-only";

import type { SQL } from "drizzle-orm";
import { serviceVendors } from "@/lib/db/schema/service-fulfilment";
import { orgOfUser, ownedRow } from "@/lib/tenancy/row-owner";

/** A vendor without a stamp belongs to the company of whoever registered it. */
export const serviceVendorOwnedByOrg = (organizationId: string): SQL =>
  ownedRow(
    serviceVendors.organizationId,
    organizationId,
    orgOfUser(serviceVendors.createdBy),
  );
