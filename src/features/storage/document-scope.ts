import "server-only";

import { sql, type SQL } from "drizzle-orm";
import { documents } from "@/lib/db/schema/documents";
import {
  orgOfBooking,
  orgOfOwner,
  orgOfProject,
  orgOfUser,
  orgOfVilla,
  ownedRow,
} from "@/lib/tenancy/row-owner";

/**
 * A document without a stamp belongs to the company of the record it is
 * attached to, else of whoever uploaded it.
 */
const orgOfDocumentSubject: SQL = sql`(case ${documents.entityType}
  when 'project' then ${orgOfProject(documents.entityId)}
  when 'villa' then ${orgOfVilla(documents.entityId)}
  when 'booking' then ${orgOfBooking(documents.entityId)}
  when 'owner' then ${orgOfOwner(documents.entityId)}
  when 'supplier' then (select _s.organization_id from suppliers _s where _s.id = ${documents.entityId})
  when 'operation_task' then (select _t.organization_id from operation_tasks _t where _t.id = ${documents.entityId})
  when 'task' then (select _t.organization_id from operation_tasks _t where _t.id = ${documents.entityId})
  when 'maintenance' then (select ${orgOfVilla(sql`_m.villa_id`)} from maintenance_tickets _m where _m.id = ${documents.entityId})
end)`;

export const documentOwnedByOrg = (organizationId: string): SQL =>
  ownedRow(
    documents.organizationId,
    organizationId,
    orgOfDocumentSubject,
    orgOfUser(documents.uploadedBy),
  );
