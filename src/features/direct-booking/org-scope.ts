import "server-only";

/** Ownership predicates for the direct-booking tables (see row-owner.ts). */

import { sql, type SQL } from "drizzle-orm";
import {
  directBookingHolds,
  directBookingRequests,
} from "@/lib/db/schema/direct-booking";
import {
  directBookingDepositEvents,
  directBookingDeposits,
  paymentProviderAccounts,
} from "@/lib/db/schema/payments";
import {
  ownedRow,
  orgOfDeposit,
  orgOfHold,
  orgOfRequest,
  orgOfVilla,
  type Ref,
} from "@/lib/tenancy/row-owner";

export const holdOwnedByOrg = (organizationId: string): SQL =>
  ownedRow(
    directBookingHolds.organizationId,
    organizationId,
    orgOfVilla(directBookingHolds.villaId),
  );

export const requestOwnedByOrg = (organizationId: string): SQL =>
  ownedRow(
    directBookingRequests.organizationId,
    organizationId,
    orgOfHold(directBookingRequests.holdId),
    orgOfVilla(directBookingRequests.villaId),
  );

export const depositOwnedByOrg = (organizationId: string): SQL =>
  ownedRow(
    directBookingDeposits.organizationId,
    organizationId,
    orgOfRequest(directBookingDeposits.requestId),
    orgOfHold(directBookingDeposits.holdId),
  );

export const depositEventOwnedByOrg = (organizationId: string): SQL =>
  ownedRow(
    directBookingDepositEvents.organizationId,
    organizationId,
    orgOfDeposit(directBookingDepositEvents.depositId),
  );

/** Threads, status snapshots and guest notifications hang off a hold. */
export const holdChildOwnedByOrg = (
  organizationColumn: Ref,
  holdIdColumn: Ref,
  organizationId: string,
): SQL => ownedRow(organizationColumn, organizationId, orgOfHold(holdIdColumn));

/**
 * PSP accounts: the company's own, plus the platform's manual stub (a seed row
 * with no credentials; no tenant screen or action writes this table).
 */
export const providerAccountUsableByOrg = (organizationId: string): SQL =>
  sql`(${paymentProviderAccounts.organizationId} = ${organizationId} or (${paymentProviderAccounts.organizationId} is null and ${paymentProviderAccounts.providerKey} = 'manual_stub' and ${paymentProviderAccounts.configPrivateEncrypted} is null))`;
