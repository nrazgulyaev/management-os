import "server-only";
import { sql } from "drizzle-orm";
import { requireOrgId } from "@/features/auth/require-org";
import { getDb, rowsOf } from "@/lib/db/client";
import { baliDate } from "@/lib/stay-dates";
import { firstDayFor, type VillaOwners } from "./pure";

type Db = Pick<NonNullable<ReturnType<typeof getDb>>, "execute">;

export async function readVillaOwners(db: Db, organizationId: string, villaIds: string[]): Promise<Map<string, VillaOwners>> {
  if (villaIds.length === 0) return new Map();
  const rows = rowsOf<{ id: string; first: string | null; shares: { id: string; name: string; percent: number; startsOn: string; endsOn: string | null; status: string }[] }>(
    await db.execute(sql`
      select v.id::text as id,
             (select min(b.check_in)::text from bookings b where b.villa_id = v.id and b.status in ('confirmed','checked_in','checked_out')) as first,
             coalesce((select json_agg(json_build_object('id', o.id, 'name', o.display_name, 'percent', s.share_percent::float, 'startsOn', s.starts_on, 'endsOn', s.ends_on, 'status', s.status) order by s.share_percent desc, o.display_name)
                         from ownership_shares s join owners o on o.id = s.owner_id where s.villa_id = v.id), '[]'::json) as shares
        from villas v join projects p on p.id = v.project_id
       where p.organization_id = ${organizationId}::uuid and v.id in (${sql.join(villaIds.map((id) => sql`${id}::uuid`), sql`, `)})`),
  );
  const today = baliDate();
  return new Map(
    rows.map((r) => [
      r.id,
      {
        owners: r.shares.filter((s) => s.status === "active" && (!s.endsOn || s.endsOn >= today)).map(({ id, name, percent, startsOn }) => ({ id, name, percent, startsOn })),
        from: firstDayFor(today, r.first, r.shares.filter((s) => s.status === "ended" || (s.status === "active" && s.endsOn && s.endsOn < today))),
      },
    ]),
  );
}

/** Who owns each villa now, for the form that sets an owner. */
export async function ownersOfVillas(villaIds: string[]): Promise<Map<string, VillaOwners>> {
  const db = getDb();
  return db ? readVillaOwners(db, await requireOrgId(), villaIds) : new Map();
}
