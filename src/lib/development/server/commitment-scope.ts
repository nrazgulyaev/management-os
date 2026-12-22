import "server-only";

/**
 * A commitment without a stamp belongs to its investor's company. Investors are
 * always stamped, so no commitment drops out of its own company's totals.
 */

import type { SQL } from "drizzle-orm";
import { capitalCommitments } from "@/lib/db/schema/investor-capital";
import { orgOfInvestor, ownedRow } from "@/lib/tenancy/row-owner";

export const commitmentOwnedByOrg = (organizationId: string): SQL =>
  ownedRow(
    capitalCommitments.organizationId,
    organizationId,
    orgOfInvestor(capitalCommitments.investorId),
  );
