import "server-only";

/**
 * Who owns a row whose organization_id column is nullable.
 *
 * A stamped row belongs to the stamped org. A row written before the stamp
 * existed (NULL) belongs to the org of its parent. A row with neither is owned
 * by nobody and no tenant sees it. A bare `organization_id IS NULL` must never
 * grant access: that showed the row to every company.
 *
 * The one exception is platform reference data, see reference-scope.ts.
 *
 * Every `orgOf*` helper is a scalar subquery yielding the parent's org or NULL.
 * Pass the child's column as `ref` (a Drizzle column, or sql`alias.column` in
 * raw queries).
 */

import { sql, type AnyColumn, type SQL } from "drizzle-orm";

export type Ref = AnyColumn | SQL | string;

/**
 * `column = org`, or `column IS NULL` and the first parent that has an org is
 * this org. Parents are tried in the order given.
 */
export function ownedRow(
  column: Ref,
  organizationId: string,
  ...parents: SQL[]
): SQL {
  if (parents.length === 0) return sql`${column} = ${organizationId}`;
  const owner =
    parents.length === 1
      ? parents[0]
      : sql`coalesce(${sql.join(parents, sql`, `)})`;
  return sql`(${column} = ${organizationId} or (${column} is null and ${owner} = ${organizationId}))`;
}

export const orgOfUser = (ref: Ref): SQL =>
  sql`(select _u.organization_id from app_users _u where _u.id = ${ref})`;

export const orgOfProject = (ref: Ref): SQL =>
  sql`(select _pr.organization_id from projects _pr where _pr.id = ${ref})`;

export const orgOfVilla = (ref: Ref): SQL =>
  sql`(select _vp.organization_id from villas _vv join projects _vp on _vp.id = _vv.project_id where _vv.id = ${ref})`;

/** The org of a villa, or of a project when there is no villa. Either id may be missing. */
export const orgOfPlace = (villaId: Ref | null, projectId: Ref | null): SQL =>
  sql`coalesce(${orgOfVilla(villaId ?? sql`null::uuid`)}, ${orgOfProject(projectId ?? sql`null::uuid`)})`;

export const orgOfBooking = (ref: Ref): SQL =>
  sql`(select _bk.organization_id from bookings _bk where _bk.id = ${ref})`;

export const orgOfInvestor = (ref: Ref): SQL =>
  sql`(select _iv.organization_id from investors _iv where _iv.id = ${ref})`;

export const orgOfStayToken = (ref: Ref): SQL =>
  sql`(select _st.organization_id from guest_stay_tokens _st where _st.id = ${ref})`;

export const orgOfHold = (ref: Ref): SQL =>
  sql`(select coalesce(_h.organization_id, ${orgOfVilla(sql`_h.villa_id`)}) from direct_booking_holds _h where _h.id = ${ref})`;

export const orgOfRequest = (ref: Ref): SQL =>
  sql`(select coalesce(_rq.organization_id, ${orgOfHold(sql`_rq.hold_id`)}, ${orgOfVilla(sql`_rq.villa_id`)}) from direct_booking_requests _rq where _rq.id = ${ref})`;

export const orgOfDeposit = (ref: Ref): SQL =>
  sql`(select coalesce(_dp.organization_id, ${orgOfRequest(sql`_dp.request_id`)}, ${orgOfHold(sql`_dp.hold_id`)}) from direct_booking_deposits _dp where _dp.id = ${ref})`;

export const orgOfHandoff = (ref: Ref): SQL =>
  sql`(select coalesce(_hf.organization_id, ${orgOfStayToken(sql`_hf.guest_stay_token_id`)}) from guest_ai_handoffs _hf where _hf.id = ${ref})`;

/** An owner without a stamp belongs to the org of its oldest ownership share. */
export const orgOfOwner = (ref: Ref): SQL =>
  sql`(select coalesce(_ow.organization_id, (
        select coalesce(${orgOfVilla(sql`_os.villa_id`)}, ${orgOfProject(sql`_os.project_id`)})
          from ownership_shares _os where _os.owner_id = _ow.id
         order by _os.created_at, _os.id limit 1))
      from owners _ow where _ow.id = ${ref})`;

export const orgOfGuest = (ref: Ref): SQL =>
  sql`(select coalesce(_g.organization_id, (
        select _gb.organization_id from bookings _gb where _gb.guest_id = _g.id
         order by _gb.created_at, _gb.id limit 1))
      from guests _g where _g.id = ${ref})`;

/** Parents of an unstamped contact row, given its own link columns. */
export function contactParents(c: {
  id: Ref;
  linkedAppUserId: Ref;
  createdBy: Ref;
  linkedOwnerId: Ref;
  linkedGuestId: Ref;
}): SQL[] {
  return [
    orgOfUser(c.linkedAppUserId),
    orgOfUser(c.createdBy),
    sql`(select _by.organization_id from buyers _by where _by.contact_id = ${c.id} order by _by.created_at, _by.id limit 1)`,
    sql`(select coalesce(_cr.organization_id, ${orgOfProject(sql`_cr.scope_project_id`)}, ${orgOfVilla(sql`_cr.scope_unit_id`)})
           from contact_roles _cr where _cr.contact_id = ${c.id}
          order by _cr.created_at, _cr.id limit 1)`,
    orgOfOwner(c.linkedOwnerId),
    orgOfGuest(c.linkedGuestId),
  ];
}

export const orgOfContact = (ref: Ref): SQL =>
  sql`(select coalesce(_c.organization_id, ${sql.join(
    contactParents({
      id: sql`_c.id`,
      linkedAppUserId: sql`_c.linked_app_user_id`,
      createdBy: sql`_c.created_by`,
      linkedOwnerId: sql`_c.linked_owner_id`,
      linkedGuestId: sql`_c.linked_guest_id`,
    }),
    sql`, `,
  )}) from contacts _c where _c.id = ${ref})`;

export const orgOfTicket = (ref: Ref): SQL =>
  sql`(select coalesce(${orgOfVilla(sql`_mt.villa_id`)}, ${orgOfProject(sql`_mt.project_id`)}) from maintenance_tickets _mt where _mt.id = ${ref})`;
