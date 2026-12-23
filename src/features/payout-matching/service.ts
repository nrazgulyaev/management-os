import "server-only";

import { createHash } from "node:crypto";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { requireDb, rowsOf } from "@/lib/db/client";
import { bookings, bookingChannels } from "@/lib/db/schema/bookings";
import { villas } from "@/lib/db/schema/projects";
import {
  payoutColumnMaps,
  payoutExpectedWaivers,
  payoutMatchingSettings,
  payoutReports,
  platformPayoutLines,
  platformPayouts,
} from "@/lib/db/schema/payout-matching";
import { baliDate, addDaysIso } from "@/features/availability/villa-availability";
import {
  PLATFORMS,
  addTotals,
  expectedPayout,
  judgeBooking,
  judgeUnlinked,
  lineKeys,
  noTotals,
  normalCode,
  numericToMinor,
  readReport,
  sameSideOfSale,
  suggestBooking,
  type BookingFacts,
  type Mapping,
  type Platform,
  type Reason,
  type Totals,
} from "./pure";

type Db = ReturnType<typeof requireDb>;
export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

export const KEEP_RAW_DAYS = 90;
const ID_LIST = (ids: string[]) => sql`(select jsonb_array_elements_text(${JSON.stringify(ids)}::text::jsonb))`;

/** One company changes its payout data one operation at a time: no line is judged twice at once. */
export function locked<T>(organizationId: string, work: (tx: Tx) => Promise<T>): Promise<T> {
  return requireDb().transaction(async (tx) => {
    await tx.execute(sql`set local lock_timeout = '20s'`);
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${"payout-matching:" + organizationId}, 0))`);
    return work(tx);
  });
}

export async function forgetPayoutRows(): Promise<void> {
  await requireDb().execute(
    sql`update platform_payout_lines set raw = null where raw is not null and created_at < now() - make_interval(days => ${KEEP_RAW_DAYS})`,
  );
}

// ── settings ─────────────────────────────────────────────────────────────────

export async function getSettings(organizationId: string, db: Db | Tx = requireDb()) {
  const [row] = await db.select().from(payoutMatchingSettings).where(eq(payoutMatchingSettings.organizationId, organizationId));
  const tolerance = row?.tolerance ?? {};
  return {
    lateAfterDays: row?.lateAfterDays ?? 14,
    tolerance,
    toleranceFor: (currency: string) => BigInt(tolerance[currency] ?? "0"),
  };
}

export async function getColumnMaps(organizationId: string): Promise<Partial<Record<Platform, Mapping>>> {
  const rows = await requireDb().select().from(payoutColumnMaps).where(eq(payoutColumnMaps.organizationId, organizationId));
  return Object.fromEntries(rows.map((r) => [r.platform, r.mapping as Mapping]));
}

// ── matching ─────────────────────────────────────────────────────────────────

const facts = (b: { status: string; currency: string; grossAmount: string; channelFeeAmount: string }): BookingFacts => ({
  status: b.status,
  currency: b.currency,
  grossMinor: numericToMinor(b.grossAmount),
  channelFeeMinor: numericToMinor(b.channelFeeAmount),
});

/**
 * Links and judges the given lines. Lines a person accepted or ignored, lines in closed payouts
 * and links a person made are left as they are, but still count towards their booking's total.
 */
export async function matchLines(tx: Tx, organizationId: string, lineIds: string[], alsoBookings: string[] = []): Promise<void> {
  const own = eq(platformPayoutLines.organizationId, organizationId);
  const settings = await getSettings(organizationId, tx);
  const lines = lineIds.length
    ? await tx.select().from(platformPayoutLines).where(and(own, sql`${platformPayoutLines.id}::text in ${ID_LIST(lineIds)}`))
    : [];
  const open = lines.filter((l) => l.state === "ok" || l.state === "open");

  const codes = [...new Set(open.filter((l) => !l.linkedByPerson && l.code).map((l) => l.code))];
  const found = codes.length
    ? rowsOf<{ code: string; booking_id: string; channel_key: string | null }>(
        await tx.execute(sql`
          with codes as (select jsonb_array_elements_text(${JSON.stringify(codes)}::text::jsonb) as code)
          select distinct x.code, x.booking_id, x.channel_key from (
            select upper(regexp_replace(b.source_reference, '\\s', '', 'g')) as code, b.id as booking_id, c.key as channel_key
              from bookings b left join booking_channels c on c.id = b.channel_id where b.organization_id = ${organizationId}
            union all
            select upper(regexp_replace(b.booking_code, '\\s', '', 'g')), b.id, c.key
              from bookings b left join booking_channels c on c.id = b.channel_id where b.organization_id = ${organizationId}
            union all
            select upper(regexp_replace(r.external_reservation_id, '\\s', '', 'g')), b.id, cc.channel
              from channel_reservations r
              join channel_connections cc on cc.id = r.channel_connection_id
              join bookings b on b.id = r.internal_booking_id and b.organization_id = r.organization_id
             where r.organization_id = ${organizationId}
          ) x join codes using (code)`),
      )
    : [];

  const linked = new Map<string, string | null>();
  const matches = new Map<string, number>();
  for (const l of open) {
    if (l.linkedByPerson && l.bookingId) linked.set(l.id, l.bookingId);
    else {
      const ids = [...new Set(found.filter((f) => f.code === l.code && sameSideOfSale(l.platform as Platform, f.channel_key)).map((f) => f.booking_id))];
      linked.set(l.id, ids.length === 1 ? ids[0] : null);
      matches.set(l.id, ids.length);
    }
  }
  if (open.length) await writeLinks(tx, organizationId, open.map((l) => ({ id: l.id, booking_id: linked.get(l.id) ?? null })));

  const bookingIds = [...new Set([...alsoBookings, ...lines.map((l) => l.bookingId), ...linked.values()].filter((id): id is string => !!id))];
  const verdicts: VerdictRow[] = [];
  if (bookingIds.length) {
    const rows = await tx
      .select({ id: bookings.id, status: bookings.status, currency: bookings.currency, grossAmount: bookings.grossAmount, channelFeeAmount: bookings.channelFeeAmount })
      .from(bookings)
      .where(and(eq(bookings.organizationId, organizationId), sql`${bookings.id}::text in ${ID_LIST(bookingIds)}`));
    const pointing = await tx
      .select({ line: platformPayoutLines, payoutStatus: platformPayouts.status })
      .from(platformPayoutLines)
      .innerJoin(platformPayouts, eq(platformPayouts.id, platformPayoutLines.payoutId))
      .where(and(own, sql`${platformPayoutLines.bookingId}::text in ${ID_LIST(bookingIds)}`))
      .orderBy(sql`${platformPayouts.paidOn} asc nulls last`, asc(platformPayoutLines.createdAt), asc(platformPayoutLines.rowNo));
    for (const b of rows) {
      // A line set aside by a person is not a payment of this booking.
      const group = pointing.filter((p) => p.line.bookingId === b.id && p.line.state !== "ignored");
      const judged = judgeBooking(group.map((p) => p.line), facts(b), settings.toleranceFor);
      for (const { line, payoutStatus } of group) {
        const v = judged.get(line.id)!;
        if (payoutStatus === "open" && (line.state === "ok" || line.state === "open")) {
          verdicts.push(verdict(line.id, v.reasons.length ? "difference" : "matched", v.reasons, v.expectedMinor, v.differenceMinor, null));
        }
      }
    }
  }

  const unlinked = open.filter((l) => !linked.get(l.id));
  const arrivals = [...new Set(unlinked.map((l) => l.checkIn).filter((d): d is string => !!d))];
  const candidates = arrivals.length
    ? await tx
        .select({
          id: bookings.id, checkIn: bookings.checkIn, checkOut: bookings.checkOut, status: bookings.status, currency: bookings.currency,
          grossAmount: bookings.grossAmount, channelFeeAmount: bookings.channelFeeAmount, channelKey: bookingChannels.key,
          villaName: villas.name, unitCode: villas.unitCode,
        })
        .from(bookings)
        .innerJoin(villas, eq(villas.id, bookings.villaId))
        .leftJoin(bookingChannels, eq(bookingChannels.id, bookings.channelId))
        .where(
          and(
            eq(bookings.organizationId, organizationId),
            inArray(bookings.status, ["confirmed", "checked_in", "checked_out"]),
            sql`${bookings.checkIn}::text in ${ID_LIST(arrivals)}`,
            sql`not exists (select 1 from platform_payout_lines p where p.organization_id = ${organizationId} and p.booking_id = ${bookings.id})`,
          ),
        )
    : [];
  for (const l of unlinked) {
    const near = candidates
      .filter((c) => c.checkIn === l.checkIn && sameSideOfSale(l.platform as Platform, c.channelKey))
      .map((c) => ({ id: c.id, checkOut: c.checkOut, currency: c.currency, expectedMinor: expectedPayout(facts(c)), villaWords: [c.villaName, c.unitCode].filter((w): w is string => !!w) }));
    const suggested = suggestBooking(l, near, settings.toleranceFor(l.currency));
    verdicts.push(verdict(l.id, "unmatched", [judgeUnlinked(l, matches.get(l.id) ?? 0)], null, null, suggested));
  }

  if (verdicts.length) {
    await tx.execute(sql`
      update platform_payout_lines l
         set status = v.status, reasons = array(select jsonb_array_elements_text(v.reasons)),
             expected_minor = v.expected_minor::bigint, difference_minor = v.difference_minor::bigint,
             suggested_booking_id = v.suggested_booking_id,
             state = case when v.status = 'matched' then 'ok' else 'open' end
        from jsonb_to_recordset(${JSON.stringify(verdicts)}::text::jsonb)
          as v(id uuid, status text, reasons jsonb, expected_minor text, difference_minor text, suggested_booking_id uuid)
       where l.id = v.id and l.organization_id = ${organizationId}`);
  }
}

type VerdictRow = ReturnType<typeof verdict>;
function verdict(id: string, status: string, reasons: Reason[], expected: bigint | null, difference: bigint | null, suggested: string | null) {
  return { id, status, reasons, expected_minor: expected?.toString() ?? null, difference_minor: difference?.toString() ?? null, suggested_booking_id: suggested };
}

async function writeLinks(tx: Tx, organizationId: string, rows: Array<{ id: string; booking_id: string | null }>) {
  await tx.execute(sql`
    update platform_payout_lines l set booking_id = v.booking_id
      from jsonb_to_recordset(${JSON.stringify(rows)}::text::jsonb) as v(id uuid, booking_id uuid)
     where l.id = v.id and l.organization_id = ${organizationId}`);
}

// ── import ───────────────────────────────────────────────────────────────────

export type ImportResult =
  | { ok: true; reportId: string; added: number; repeated: number; skippedEmpty: number; skippedType: number; alreadyUploaded: boolean }
  | { ok: false; error: string };

export async function importReport(input: {
  organizationId: string;
  userId: string | null;
  platform: Platform;
  fileName: string;
  table: string[][];
  mapping: Mapping;
}): Promise<ImportResult> {
  const { organizationId, userId, platform, mapping } = input;
  const read = readReport(input.table, mapping);
  if (!read.ok) return read;
  const contentHash = createHash("sha256").update(JSON.stringify(input.table)).digest("hex");
  const keys = lineKeys(read.lines).map((k) => createHash("sha256").update(k).digest("hex"));
  await forgetPayoutRows();

  return locked(organizationId, async (tx): Promise<ImportResult> => {
    await tx
      .insert(payoutColumnMaps)
      .values({ organizationId, platform, mapping, updatedBy: userId })
      .onConflictDoUpdate({ target: [payoutColumnMaps.organizationId, payoutColumnMaps.platform], set: { mapping, updatedBy: userId, updatedAt: new Date() } });

    const [report] = await tx
      .insert(payoutReports)
      .values({ organizationId, platform, fileName: input.fileName, contentHash, uploadedBy: userId })
      .onConflictDoNothing()
      .returning({ id: payoutReports.id });
    if (!report) {
      const [before] = await tx
        .select({ id: payoutReports.id })
        .from(payoutReports)
        .where(and(eq(payoutReports.organizationId, organizationId), eq(payoutReports.platform, platform), eq(payoutReports.contentHash, contentHash)));
      return { ok: true, reportId: before.id, added: 0, repeated: read.lines.length, skippedEmpty: 0, skippedType: 0, alreadyUploaded: true };
    }

    const heads = new Map<string, (typeof read.lines)[number]>();
    for (const l of read.lines) {
      const k = `${l.payoutKey}\n${l.currency}`;
      if (!heads.has(k) || (!heads.get(k)!.paidOn && l.paidOn)) heads.set(k, l);
    }
    await tx
      .insert(platformPayouts)
      .values([...heads.values()].map((l) => ({ organizationId, platform, payoutKey: l.payoutKey, currency: l.currency, reference: l.payoutRef, paidOn: l.paidOn })))
      .onConflictDoNothing();
    const payouts = await tx
      .select({ id: platformPayouts.id, key: platformPayouts.payoutKey, currency: platformPayouts.currency })
      .from(platformPayouts)
      .where(and(eq(platformPayouts.organizationId, organizationId), eq(platformPayouts.platform, platform)));
    const payoutId = new Map(payouts.map((p) => [`${p.key}\n${p.currency}`, p.id]));

    const values = read.lines.map((l, i) => ({
      organizationId,
      payoutId: payoutId.get(`${l.payoutKey}\n${l.currency}`)!,
      reportId: report.id,
      platform,
      lineKey: keys[i],
      rowNo: l.rowNo,
      code: l.code,
      kindLabel: l.kindLabel,
      listing: l.listing,
      checkIn: l.checkIn,
      checkOut: l.checkOut,
      amountMinor: l.amountMinor,
      grossMinor: l.grossMinor,
      commissionMinor: l.commissionMinor,
      taxMinor: l.taxMinor,
      currency: l.currency,
      raw: l.raw,
    }));
    const added: Array<{ id: string; payoutId: string }> = [];
    for (let i = 0; i < values.length; i += 500) {
      added.push(
        ...(await tx.insert(platformPayoutLines).values(values.slice(i, i + 500)).onConflictDoNothing().returning({ id: platformPayoutLines.id, payoutId: platformPayoutLines.payoutId })),
      );
    }
    // Payouts that got no line of their own (all repeats) are not kept.
    await dropEmptyPayouts(tx, organizationId);
    const touched = [...new Set(added.map((a) => a.payoutId))];
    if (touched.length) {
      await tx
        .update(platformPayouts)
        .set({ status: "open", closedAt: null, closedBy: null })
        .where(and(eq(platformPayouts.organizationId, organizationId), sql`${platformPayouts.id}::text in ${ID_LIST(touched)}`));
    }
    const repeated = values.length - added.length;
    await tx
      .update(payoutReports)
      .set({ linesAdded: added.length, linesRepeated: repeated, rowsSkipped: read.skippedEmpty + read.skippedType })
      .where(eq(payoutReports.id, report.id));
    await matchLines(tx, organizationId, added.map((a) => a.id));
    return { ok: true, reportId: report.id, added: added.length, repeated, skippedEmpty: read.skippedEmpty, skippedType: read.skippedType, alreadyUploaded: false };
  });
}

export async function dropEmptyPayouts(tx: Tx, organizationId: string): Promise<void> {
  await tx.execute(sql`
    delete from platform_payouts p where p.organization_id = ${organizationId}
       and not exists (select 1 from platform_payout_lines l where l.payout_id = p.id)`);
}

// ── reading ──────────────────────────────────────────────────────────────────

export async function listPayouts(organizationId: string) {
  const db = requireDb();
  const [payouts, sums] = await Promise.all([
    db
      .select()
      .from(platformPayouts)
      .where(eq(platformPayouts.organizationId, organizationId))
      .orderBy(sql`${platformPayouts.paidOn} desc nulls last`, desc(platformPayouts.createdAt))
      .limit(500),
    db.execute(sql`
      select payout_id, status, sum(amount_minor)::text as amount, count(*)::int as lines, (count(*) filter (where state = 'open'))::int as open
        from platform_payout_lines where organization_id = ${organizationId} group by payout_id, status`),
  ]);
  const byPayout = new Map<string, Totals>();
  const byCurrency = new Map<string, Totals>();
  const currencyOf = new Map(payouts.map((p) => [p.id, p.currency]));
  for (const s of rowsOf<{ payout_id: string; status: "matched" | "difference" | "unmatched"; amount: string; lines: number; open: number }>(sums)) {
    const currency = currencyOf.get(s.payout_id);
    if (!currency) continue;
    for (const [map, key] of [[byPayout, s.payout_id], [byCurrency, currency]] as const) {
      map.set(key, addTotals(map.get(key) ?? noTotals(), s.status, BigInt(s.amount), s.lines, s.open));
    }
  }
  return { payouts: payouts.map((p) => ({ ...p, totals: byPayout.get(p.id) ?? noTotals() })), currencies: [...byCurrency.entries()].sort() };
}

export async function getPayout(organizationId: string, payoutId: string) {
  const db = requireDb();
  const [payout] = await db.select().from(platformPayouts).where(and(eq(platformPayouts.organizationId, organizationId), eq(platformPayouts.id, payoutId)));
  if (!payout) return null;
  const rows = rowsOf<LineRow>(
    await db.execute(sql`
      select l.id, l.code, l.kind_label, l.listing, l.check_in::text as check_in, l.check_out::text as check_out,
             l.amount_minor::text as amount_minor, l.expected_minor::text as expected_minor, l.difference_minor::text as difference_minor,
             l.commission_minor::text as commission_minor, l.tax_minor::text as tax_minor,
             l.currency, l.status, l.reasons, l.state, l.note, l.booking_id,
             b.booking_code, v.name as villa_name, b.check_in::text as booking_check_in, b.channel_fee_amount::text as booking_fee,
             s.id as suggested_id, s.booking_code as suggested_code, sv.name as suggested_villa,
             s.check_in::text as suggested_check_in, s.check_out::text as suggested_check_out
        from platform_payout_lines l
        left join bookings b on b.id = l.booking_id and b.organization_id = l.organization_id
        left join villas v on v.id = b.villa_id
        left join bookings s on s.id = l.suggested_booking_id and s.organization_id = l.organization_id
        left join villas sv on sv.id = s.villa_id
       where l.organization_id = ${organizationId} and l.payout_id = ${payoutId}
       order by (l.state <> 'open'), l.row_no, l.id`),
  );
  const totals = rows.reduce((t, r) => addTotals(t, r.status, BigInt(r.amount_minor), 1, r.state === "open" ? 1 : 0), noTotals());
  return { payout, lines: rows, totals };
}

export interface LineRow {
  id: string;
  code: string;
  kind_label: string | null;
  listing: string | null;
  check_in: string | null;
  check_out: string | null;
  amount_minor: string;
  expected_minor: string | null;
  difference_minor: string | null;
  commission_minor: string | null;
  tax_minor: string | null;
  currency: string;
  status: "matched" | "difference" | "unmatched";
  reasons: string[];
  state: "ok" | "open" | "accepted" | "ignored";
  note: string | null;
  booking_id: string | null;
  booking_code: string | null;
  villa_name: string | null;
  booking_check_in: string | null;
  booking_fee: string | null;
  suggested_id: string | null;
  suggested_code: string | null;
  suggested_villa: string | null;
  suggested_check_in: string | null;
  suggested_check_out: string | null;
}

export function listUploads(organizationId: string) {
  return requireDb()
    .select()
    .from(payoutReports)
    .where(eq(payoutReports.organizationId, organizationId))
    .orderBy(desc(payoutReports.uploadedAt))
    .limit(30);
}

export interface NotPaidRow {
  booking_id: string;
  booking_code: string;
  reference: string | null;
  villa_name: string;
  platform: Platform;
  check_in: string;
  check_out: string;
  currency: string;
  expected_minor: string;
}

/**
 * Stays sold on a platform that ended more than the company's waiting time ago and appear in no
 * payout. Only for platforms whose reports were uploaded, from a month before the first payout.
 * Stays where the guest pays us directly are left out.
 */
export async function listNotPaid(organizationId: string, today = baliDate()): Promise<NotPaidRow[]> {
  const db = requireDb();
  const { lateAfterDays } = await getSettings(organizationId);
  const first = rowsOf<{ platform: Platform; since: string }>(
    await db.execute(sql`
      select p.platform, coalesce(min(p.paid_on), min(l.check_in), min(p.created_at)::date)::text as since
        from platform_payouts p join platform_payout_lines l on l.payout_id = p.id
       where p.organization_id = ${organizationId} group by p.platform`),
  );
  const scope = first.flatMap((f) => (PLATFORMS[f.platform]?.channels ?? []).map((key) => ({ key, platform: f.platform, since: addDaysIso(f.since, -31) })));
  if (!scope.length) return [];
  return rowsOf<NotPaidRow>(
    await db.execute(sql`
      select b.id as booking_id, b.booking_code, b.source_reference as reference, v.name as villa_name, s.platform,
             b.check_in::text as check_in, b.check_out::text as check_out, b.currency,
             round((b.gross_amount - b.channel_fee_amount) * 100)::bigint::text as expected_minor
        from bookings b
        join booking_channels c on c.id = b.channel_id
        join jsonb_to_recordset(${JSON.stringify(scope)}::text::jsonb) as s(key text, platform text, since date) on s.key = c.key
        join villas v on v.id = b.villa_id
       where b.organization_id = ${organizationId}
         and b.status in ('confirmed', 'checked_in', 'checked_out')
         and b.gross_amount > b.channel_fee_amount
         and b.check_in >= s.since and b.check_out < ${addDaysIso(today, -lateAfterDays)}::date
         and not exists (select 1 from platform_payout_lines l where l.organization_id = b.organization_id and l.booking_id = b.id and l.amount_minor > 0)
         and not exists (select 1 from platform_payout_lines l where l.organization_id = b.organization_id and l.platform = s.platform and l.amount_minor > 0
                          and l.code in (upper(regexp_replace(coalesce(b.source_reference, b.booking_code), '\\s', '', 'g')), upper(b.booking_code)))
         and not exists (select 1 from payout_expected_waivers w where w.booking_id = b.id and w.organization_id = b.organization_id)
         and not exists (select 1 from channel_reservations r where r.organization_id = b.organization_id and r.internal_booking_id = b.id and r.payment_collected_by = 'hotel_collect')
       order by b.check_out, b.booking_code
       limit 200`),
  );
}

export function listWaived(organizationId: string) {
  return requireDb()
    .select({ bookingId: payoutExpectedWaivers.bookingId, reason: payoutExpectedWaivers.reason, bookingCode: bookings.bookingCode })
    .from(payoutExpectedWaivers)
    .innerJoin(bookings, eq(bookings.id, payoutExpectedWaivers.bookingId))
    .where(eq(payoutExpectedWaivers.organizationId, organizationId))
    .orderBy(desc(payoutExpectedWaivers.createdAt))
    .limit(100);
}

/** Org's booking by our code or the platform's, for linking a line by hand. */
export async function findBookings(tx: Tx, organizationId: string, code: string): Promise<string[]> {
  const wanted = normalCode(code);
  return rowsOf<{ id: string }>(
    await tx.execute(sql`
      select id from bookings where organization_id = ${organizationId}
         and (upper(booking_code) = ${wanted} or upper(regexp_replace(coalesce(source_reference, ''), '\\s', '', 'g')) = ${wanted})
       limit 2`),
  ).map((r) => r.id);
}
