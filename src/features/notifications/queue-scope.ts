import "server-only";

import { sql, type SQL } from "drizzle-orm";
import {
  notificationPreferences,
  notificationQueue,
} from "@/lib/db/schema/notifications";
import {
  orgOfGuest,
  orgOfOwner,
  orgOfUser,
  ownedRow,
  type Ref,
} from "@/lib/tenancy/row-owner";

/** The company of a notification's addressee; NULL for a role. */
export const orgOfRecipient = (type: Ref, id: Ref): SQL =>
  sql`(case ${type}
    when 'internal_user' then ${orgOfUser(id)}
    when 'owner' then ${orgOfOwner(id)}
    when 'guest' then ${orgOfGuest(id)}
  end)`;

/** Queue rows of this company. Unstamped rows follow their addressee. */
export const queueOwnedByOrg = (organizationId: string): SQL =>
  ownedRow(
    notificationQueue.organizationId,
    organizationId,
    orgOfRecipient(notificationQueue.recipientType, notificationQueue.recipientId),
  );

export const preferenceOwnedByOrg = (organizationId: string): SQL =>
  ownedRow(
    notificationPreferences.organizationId,
    organizationId,
    orgOfUser(notificationPreferences.appUserId),
    orgOfOwner(notificationPreferences.ownerId),
  );
