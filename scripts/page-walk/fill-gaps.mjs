// Puts one minimal row into each table behind a dynamic route that has none for
// the rich tenant, so the route can be walked with a real id. Foreign keys are
// taken from the same tenant; enum-like CHECK columns get their first value.
import { randomUUID } from "node:crypto";

/** Columns where "any text / any JSON" is not what the app writes. */
const SHAPES = {
  "owner_booking_summaries.public_status": "confirmed",
  "owner_booking_summaries.source_type": "direct_booking",
};
/** JSON columns that hold lists. */
const JSON_LISTS = /steps|checkpoints|items|list|materials|tools|equipment|photos|tags|actions|entities|breakdown$|ppe|hazards|criteria|mitigations|documents|urls|types|specifications/;

export async function fillGaps(sql, orgId, tables) {
  const filled = [], failed = [];
  const made = new Set();
  async function ensure(table, depth) {
    const cols = await sql`select column_name c, data_type t, is_nullable n, column_default d from information_schema.columns
      where table_schema = 'public' and table_name = ${table} order by ordinal_position`;
    if (!cols.length) return null;
    const orgScoped = cols.some((c) => c.c === "organization_id");
    const [row] = orgScoped
      ? await sql`select * from ${sql(table)} where organization_id = ${orgId} limit 1`
      : await sql`select * from ${sql(table)} limit 1`;
    if (row) return row;
    if (depth > 4 || made.has(table)) return null;
    made.add(table);
    const fks = Object.fromEntries((await sql`select a.attname c, f.relname p, fa.attname pc from pg_constraint k
      join pg_class r on r.oid = k.conrelid join pg_class f on f.oid = k.confrelid
      join pg_attribute a on a.attrelid = r.oid and a.attnum = k.conkey[1]
      join pg_attribute fa on fa.attrelid = f.oid and fa.attnum = k.confkey[1]
      where k.contype = 'f' and r.relname = ${table}`).map((f) => [f.c, f]));
    const checks = (await sql`select pg_get_constraintdef(k.oid) d from pg_constraint k join pg_class r on r.oid = k.conrelid where k.contype = 'c' and r.relname = ${table}`).map((x) => x.d);
    const values = {};
    for (const { c, t, n, d } of cols) {
      if (c === "organization_id") { values[c] = orgId; continue; }
      const fk = fks[c];
      if (fk && fk.p !== "organizations") {
        const parent = await ensure(fk.p, depth + 1);
        if (parent) values[c] = parent[fk.pc];
        else if (n === "NO" && d === null) values[c] = randomUUID();
        continue;
      }
      const shaped = SHAPES[`${table}.${c}`];
      if (shaped !== undefined) { values[c] = shaped; continue; }
      if (d !== null || n === "YES") continue;
      const allowed = checks.map((x) => x.match(new RegExp(`\\(\\(?${c}\\)?(?:::text)? = (?:ANY \\(\\(?ARRAY\\[)?'([^']*)'`))?.[1]).find(Boolean);
      if (allowed !== undefined) values[c] = allowed;
      else if (t === "uuid") values[c] = randomUUID();
      else if (t === "ARRAY") values[c] = [];
      else if (t === "boolean") values[c] = false;
      else if (/int|numeric|double|real/.test(t)) values[c] = 1;
      else if (t === "date") values[c] = "2026-12-01";
      else if (/timestamp/.test(t)) values[c] = new Date("2026-12-01T00:00:00Z");
      else if (/json/.test(t)) values[c] = sql.json(JSON_LISTS.test(c) ? [] : {});
      else values[c] = /email/.test(c) ? "walk@kestrel.example.test" : /currency/.test(c) ? "USD" : `pw-${c}-${randomUUID().slice(0, 6)}`;
    }
    try {
      const inserted = await sql.begin(async (tx) => {
        await tx`set local session_replication_role = replica`;
        return (await tx`insert into ${tx(table)} ${tx(values)} returning *`)[0];
      });
      filled.push(table);
      return inserted;
    } catch (e) {
      failed.push(`${table}: ${e.message}`);
      return null;
    }
  }
  for (const t of tables) await ensure(t, 0);
  return { filled, failed };
}
