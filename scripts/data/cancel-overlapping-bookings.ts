/**
 * One-off, run by the owner of the database: cancel eight demo bookings that
 * share nights with another booking, so migration 0249 can forbid overlaps.
 *
 *   npm run bookings:fix-overlaps              show what would change
 *   npm run bookings:fix-overlaps -- --apply   change it
 *
 * Only the bookings listed here, only in the demo company, only while they still
 * overlap something. All in one transaction: if any pair would remain, nothing
 * is changed.
 */
import postgres from "postgres";

const COMPANY = "ARCONIQUE_DEFAULT";
const CODES = [
  "DEMO2-BK-00048", // V001, shares nights with 00024
  "DEMO2-BK-00037", // V002, with 00025
  "DEMO2-BK-00013", // V002, with 00001 and 00049
  "DEMO2-BK-00049", // V002, with 00001 and 00013
  "DEMO2-BK-00038", // V003, with 00002
  "DEMO2-BK-00028", // V005, with 00004 and 00016
  "DEMO2-BK-00016", // V005, with 00004 and 00028
  "r342432", //        V005, test booking, with the other test booking
];

const apply = process.argv.includes("--apply");
const url = process.env.DIRECT_URL ?? process.env.DATABASE_URL;
if (!url) {
  console.error("DATABASE_URL is not set.");
  process.exit(1);
}
const db = postgres(url, { max: 1, prepare: false });
const LIVE = ["cancelled", "no_show"];

class DryRun extends Error {}

async function main() {
  try {
    await db.begin(async (tx) => {
      const [org] = await tx`SELECT id, name FROM organizations WHERE organization_code = ${COMPANY}`;
      if (!org) throw new Error(`Company ${COMPANY} not found.`);
      const rows = await tx`
        SELECT a.id, a.booking_code, v.unit_code, a.status, a.check_in::text, a.check_out::text
          FROM bookings a JOIN villas v ON v.id = a.villa_id
         WHERE a.organization_id = ${org.id} AND a.booking_code IN ${tx(CODES)}
           AND a.status NOT IN ${tx(LIVE)}
           AND EXISTS (SELECT 1 FROM bookings b
                        WHERE b.villa_id = a.villa_id AND b.id <> a.id AND b.status NOT IN ${tx(LIVE)}
                          AND daterange(a.check_in, a.check_out, '[)') && daterange(b.check_in, b.check_out, '[)'))
         ORDER BY v.unit_code, a.check_in
           FOR UPDATE OF a`;
      console.log(`${org.name}: ${rows.length} bookings to cancel`);
      console.table(rows.map(({ id: _id, ...r }) => r));
      for (const r of rows) {
        await tx`
          UPDATE bookings SET status = 'cancelled', updated_at = now(),
                 notes = COALESCE(notes || E'\n', '') || 'Cancelled: demo booking overlapped another booking of the same villa.'
           WHERE id = ${r.id}`;
        await tx`
          UPDATE villa_calendar_blocks SET status = 'cancelled', updated_at = now()
           WHERE source_type = 'booking' AND source_id = ${r.id} AND status = 'active'`;
        await tx`
          INSERT INTO audit_events (organization_id, action, entity_type, entity_id, before, after)
          VALUES (${org.id}, 'booking.cancel.overlap_cleanup', 'booking', ${r.id},
                  ${tx.json({ status: r.status })}, ${tx.json({ status: "cancelled" })})`;
      }
      const left = await tx`
        SELECT a.booking_code AS a, b.booking_code AS b
          FROM bookings a JOIN bookings b ON b.villa_id = a.villa_id AND a.id < b.id
           AND daterange(a.check_in, a.check_out, '[)') && daterange(b.check_in, b.check_out, '[)')
         WHERE a.status NOT IN ${tx(LIVE)} AND b.status NOT IN ${tx(LIVE)}`;
      if (left.length > 0) {
        console.table([...left]);
        throw new Error("Some bookings would still overlap. Nothing was changed.");
      }
      if (!apply) throw new DryRun();
    });
    console.log("Done. No bookings overlap now.");
  } catch (err) {
    if (err instanceof DryRun) console.log("This was a preview, nothing was changed. Add -- --apply to do it.");
    else {
      console.error(err instanceof Error ? err.message : err);
      process.exitCode = 1;
    }
  } finally {
    await db.end();
  }
}

void main();
