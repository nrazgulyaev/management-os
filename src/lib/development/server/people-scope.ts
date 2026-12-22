import "server-only";

/**
 * Contacts, contact roles, agents and lead sources written before the org stamp
 * existed follow their parent. A lead source with no org and no agent is a
 * platform seed row (reference-scope.ts rules): visible to all, never written
 * by a tenant.
 */

import { sql, type SQL } from "drizzle-orm";
import {
  agents,
  contactRoles,
  contacts,
  leadSources,
} from "@/lib/db/schema/contacts";
import {
  contactParents,
  orgOfContact,
  orgOfProject,
  orgOfVilla,
  ownedRow,
} from "@/lib/tenancy/row-owner";

export const contactOwnedByOrg = (organizationId: string): SQL =>
  ownedRow(
    contacts.organizationId,
    organizationId,
    ...contactParents({
      id: contacts.id,
      linkedAppUserId: contacts.linkedAppUserId,
      createdBy: contacts.createdBy,
      linkedOwnerId: contacts.linkedOwnerId,
      linkedGuestId: contacts.linkedGuestId,
    }),
  );

export const contactRoleOwnedByOrg = (organizationId: string): SQL =>
  ownedRow(
    contactRoles.organizationId,
    organizationId,
    orgOfProject(contactRoles.scopeProjectId),
    orgOfVilla(contactRoles.scopeUnitId),
    orgOfContact(contactRoles.contactId),
  );

export const agentOwnedByOrg = (organizationId: string): SQL =>
  ownedRow(agents.organizationId, organizationId, orgOfContact(agents.contactId));

export const leadSourceVisibleToOrg = (organizationId: string): SQL =>
  sql`(${leadSources.organizationId} = ${organizationId} or (${leadSources.organizationId} is null and (${leadSources.agentId} is null or exists (
    select 1 from ${agents} where ${agents.id} = ${leadSources.agentId} and ${agentOwnedByOrg(organizationId)}))))`;
