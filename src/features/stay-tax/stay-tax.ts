import "server-only";

/**
 * Reads for stay taxes and guest registration. Callers check the role and that
 * the tool is on; every query here is scoped to the organization passed in.
 */

import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import { requireDb, rowsOf } from "@/lib/db/client";
import { bookingGuests } from "@/lib/db/schema/booking-detail";
import { guestIdDocuments } from "@/lib/db/schema/guest-stays";
import { identityDocuments } from "@/lib/db/schema/identity-documents";
import { bookings, guests } from "@/lib/db/schema/bookings";
import { projects, villas } from "@/lib/db/schema/projects";
import { orgStayTax, stayTaxRules } from "@/lib/db/schema/tax";
import { decryptFromStorage } from "@/features/security-baseline/crypto";
import { monthRange, monthReport, numericToMinor, type ReportStay, type TaxRule } from "./stay-tax-pure";

/** A booking that is or was really going to happen. */
const STAYING = sql`('confirmed', 'checked_in', 'checked_out')`;

export async function stayTaxSettings(organizationId: string) {
  const [row] = await requireDb().select().from(orgStayTax).where(eq(orgStayTax.organizationId, organizationId)).limit(1);
  return {
    confirmedByName: row?.confirmedByName ?? null,
    confirmedOn: row?.confirmedOn ?? null,
    periodBy: (row?.periodBy === "check_in" ? "check_in" : "check_out") as "check_in" | "check_out",
    requiredFields: row?.requiredFields ?? [],
  };
}

export async function listTaxRules(organizationId: string): Promise<TaxRule[]> {
  const rows = await requireDb()
    .select()
    .from(stayTaxRules)
    .where(and(eq(stayTaxRules.organizationId, organizationId), isNull(stayTaxRules.archivedAt)))
    .orderBy(asc(stayTaxRules.validFrom), asc(stayTaxRules.name));
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    calc: r.calc as TaxRule["calc"],
    percent: r.percent === null ? null : r.percent.replace(/\.?0+$/, ""),
    amountMinor: r.amountMinor,
    currency: r.currency,
    base: r.base as TaxRule["base"],
    included: r.included,
    countChildren: r.countChildren,
    validFrom: r.validFrom,
    validTo: r.validTo,
    villaIds: r.villaIds,
  }));
}

export async function orgVillas(organizationId: string): Promise<{ id: string; label: string }[]> {
  const rows = await requireDb()
    .select({ id: villas.id, code: villas.unitCode, project: projects.name })
    .from(villas)
    .innerJoin(projects, eq(projects.id, villas.projectId))
    .where(eq(projects.organizationId, organizationId))
    .orderBy(asc(villas.unitCode));
  return rows.map((v) => ({ id: v.id, label: `${v.code} · ${v.project}` }));
}

export async function stayTaxMonth(organizationId: string, month: string) {
  const range = monthRange(month);
  if (!range) return null;
  const [settings, rules] = await Promise.all([stayTaxSettings(organizationId), listTaxRules(organizationId)]);
  const by = settings.periodBy === "check_in" ? sql`b.check_in` : sql`b.check_out`;
  const rows = rowsOf<{ code: string; villa_id: string; villa: string; check_in: string; check_out: string; nights: number; adults: number | null; children: number | null; currency: string; gross: string; cleaning: string | null }>(
    await requireDb().execute(sql`
      select b.booking_code as code, b.villa_id::text as villa_id, v.unit_code as villa,
             to_char(b.check_in, 'YYYY-MM-DD') as check_in, to_char(b.check_out, 'YYYY-MM-DD') as check_out,
             b.nights, b.adults, b.children, b.currency, b.gross_amount::text as gross, b.cleaning_fee_amount::text as cleaning
        from bookings b
        join villas v on v.id = b.villa_id
       where b.organization_id = ${organizationId} and b.status in ${STAYING}
         and ${by} >= ${range.from}::date and ${by} < ${range.to}::date
       order by v.unit_code, b.check_in`),
  );
  const stays: ReportStay[] = rows.map((r) => ({
    bookingCode: r.code,
    villaId: r.villa_id,
    villaName: r.villa,
    checkIn: r.check_in,
    checkOut: r.check_out,
    nights: Number(r.nights),
    adults: r.adults === null ? null : Number(r.adults),
    children: r.children === null ? null : Number(r.children),
    currency: r.currency,
    priceMinor: numericToMinor(r.gross),
    cleaningMinor: numericToMinor(r.cleaning),
  }));
  return { settings, rules, ...monthReport(stays, rules) };
}

// ── guest registration ───────────────────────────────────────────────────────

export async function registrationOfBooking(organizationId: string, bookingId: string) {
  const db = requireDb();
  const [b] = await db
    .select({
      id: bookings.id,
      code: bookings.bookingCode,
      checkIn: bookings.checkIn,
      checkOut: bookings.checkOut,
      adults: bookings.adults,
      children: bookings.children,
      villa: villas.unitCode,
      guestName: guests.fullName,
      guestNationality: guests.nationality,
    })
    .from(bookings)
    .leftJoin(villas, eq(villas.id, bookings.villaId))
    .leftJoin(guests, eq(guests.id, bookings.guestId))
    .where(and(eq(bookings.id, bookingId), eq(bookings.organizationId, organizationId)))
    .limit(1);
  if (!b) return null;
  const [party, scans, uploads] = await Promise.all([
    db.select().from(bookingGuests).where(and(eq(bookingGuests.bookingId, bookingId), eq(bookingGuests.organizationId, organizationId))).orderBy(asc(bookingGuests.sortOrder), asc(bookingGuests.createdAt)),
    // The booking was proven to be this company's above.
    db.select().from(guestIdDocuments).where(eq(guestIdDocuments.bookingId, bookingId)).limit(1),
    db
      .select({ id: identityDocuments.id })
      .from(identityDocuments)
      .where(and(eq(identityDocuments.organizationId, organizationId), eq(identityDocuments.subjectType, "guest"), eq(identityDocuments.subjectId, bookingId), inArray(identityDocuments.status, ["uploaded", "submitted", "verified"]))),
  ]);
  const scan = scans[0] ?? null;
  return {
    booking: b,
    guests: party.map((g) => ({
      id: g.id,
      fullName: g.fullName,
      kind: g.kind,
      isPrimary: g.role === "primary",
      nationality: g.nationality,
      idType: g.idType,
      idLast4: g.idLast4,
      dateOfBirth: g.dateOfBirth,
      arrivalDate: g.arrivalDate,
      departureDate: g.departureDate,
      registered: g.registeredAt !== null,
      purged: g.registrationPurgedAt !== null,
    })),
    /** What the desk already read from an ID scan. The number itself stays on the server. */
    scan: scan
      ? { fullName: scan.fullName, nationality: scan.nationality, idType: scan.docType, numberLast4: scan.documentNumberLast4 ?? scan.documentNumber?.slice(-4) ?? null }
      : null,
    uploadedDocs: uploads.length,
  };
}

/** One row per guest of every stay that arrives in the period. Full numbers: export only. */
export async function registrationExport(organizationId: string, from: string, to: string, opts: { numbers: boolean } = { numbers: true }) {
  const rows = rowsOf<{ booking_id: string; code: string; villa: string | null; check_in: string; check_out: string; full_name: string | null; kind: string | null; nationality: string | null; id_type: string | null; secret: string | null; dob: string | null; arrival: string | null; departure: string | null; purged: boolean }>(
    await requireDb().execute(sql`
      select b.id::text as booking_id, b.booking_code as code, v.unit_code as villa,
             to_char(b.check_in, 'YYYY-MM-DD') as check_in, to_char(b.check_out, 'YYYY-MM-DD') as check_out,
             g.full_name, g.kind, g.nationality, g.id_type, g.id_number_encrypted as secret,
             to_char(g.date_of_birth, 'YYYY-MM-DD') as dob,
             to_char(g.arrival_date, 'YYYY-MM-DD') as arrival, to_char(g.departure_date, 'YYYY-MM-DD') as departure,
             g.registration_purged_at is not null as purged
        from bookings b
        left join villas v on v.id = b.villa_id
        left join booking_guests g on g.booking_id = b.id and g.organization_id = b.organization_id
       where b.organization_id = ${organizationId} and b.status in ${STAYING}
         and b.check_in >= ${from}::date and b.check_in <= ${to}::date
       order by b.check_in, b.booking_code, g.sort_order, g.created_at
       limit 5000`),
  );
  return rows.map(({ secret, ...r }) => {
    let idNumber = "";
    if (secret && !opts.numbers) idNumber = "on file";
    else if (secret) {
      try {
        idNumber = decryptFromStorage(secret);
      } catch {
        idNumber = "could not be read";
      }
    }
    return { ...r, idNumber };
  });
}
