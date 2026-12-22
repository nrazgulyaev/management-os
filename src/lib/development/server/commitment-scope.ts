import "server-only";

/**
 * A commitment without a stamp belongs to its investor's company. Investors are
 * always stamped, so no commitment drops out of its own company's totals.
 */

import { sql, type SQL } from "drizzle-orm";
import { capitalCommitments, capitalDrawdowns } from "@/lib/db/schema/investor-capital";
import { orgOfInvestor, ownedRow } from "@/lib/tenancy/row-owner";

export const commitmentOwnedByOrg = (organizationId: string): SQL =>
  ownedRow(
    capitalCommitments.organizationId,
    organizationId,
    orgOfInvestor(capitalCommitments.investorId),
  );

/** A capital call without a stamp belongs to the company of its commitment. */
export const drawdownOwnedByOrg = (organizationId: string): SQL =>
  ownedRow(
    capitalDrawdowns.organizationId,
    organizationId,
    sql`(select coalesce(_cc.organization_id, ${orgOfInvestor(sql`_cc.investor_id`)}) from capital_commitments _cc where _cc.id = ${capitalDrawdowns.commitmentId})`,
  );
