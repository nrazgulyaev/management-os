import "server-only";

/**
 * Ownership of procurement rows. The stamp wins; an unstamped header resolves
 * through its request, project, villa or author, and an unstamped line through
 * its header. See @/lib/tenancy/row-owner.
 */

import { sql, type SQL } from "drizzle-orm";
import {
  purchaseOrderLines,
  purchaseOrders,
  purchaseRequestLines,
  purchaseRequests,
} from "@/lib/db/schema/inventory";
import {
  orgOfProject,
  orgOfUser,
  orgOfVilla,
  ownedRow,
  type Ref,
} from "@/lib/tenancy/row-owner";

const orgOfPurchaseRequest = (ref: Ref): SQL =>
  sql`(select coalesce(_r.organization_id, ${orgOfProject(sql`_r.project_id`)}, ${orgOfVilla(sql`_r.villa_id`)}, ${orgOfUser(sql`_r.requested_by`)}) from purchase_requests _r where _r.id = ${ref})`;

const orgOfPurchaseOrder = (ref: Ref): SQL =>
  sql`(select coalesce(_o.organization_id, ${orgOfPurchaseRequest(sql`_o.request_id`)}, ${orgOfProject(sql`_o.project_id`)}, ${orgOfVilla(sql`_o.villa_id`)}, ${orgOfUser(sql`_o.ordered_by`)}) from purchase_orders _o where _o.id = ${ref})`;

export const purchaseRequestOwnedByOrg = (organizationId: string): SQL =>
  ownedRow(
    purchaseRequests.organizationId,
    organizationId,
    orgOfProject(purchaseRequests.projectId),
    orgOfVilla(purchaseRequests.villaId),
    orgOfUser(purchaseRequests.requestedBy),
  );

export const purchaseRequestLineOwnedByOrg = (organizationId: string): SQL =>
  ownedRow(
    purchaseRequestLines.organizationId,
    organizationId,
    orgOfPurchaseRequest(purchaseRequestLines.requestId),
  );

export const purchaseOrderOwnedByOrg = (organizationId: string): SQL =>
  ownedRow(
    purchaseOrders.organizationId,
    organizationId,
    orgOfPurchaseRequest(purchaseOrders.requestId),
    orgOfProject(purchaseOrders.projectId),
    orgOfVilla(purchaseOrders.villaId),
    orgOfUser(purchaseOrders.orderedBy),
  );

export const purchaseOrderLineOwnedByOrg = (organizationId: string): SQL =>
  ownedRow(
    purchaseOrderLines.organizationId,
    organizationId,
    orgOfPurchaseOrder(purchaseOrderLines.purchaseOrderId),
  );
