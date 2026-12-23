import "server-only";

/** The letter a guest gets when a paid stay is confirmed. No link inside: only the guest's own page address carries the key. */

import { and, desc, eq } from "drizzle-orm";
import { requireDb } from "@/lib/db/client";
import { directBookingHolds, directBookingRequests } from "@/lib/db/schema/direct-booking";
import { directBookingDepositEvents, type DirectBookingDeposit } from "@/lib/db/schema/payments";
import { villas } from "@/lib/db/schema/projects";
import { asLang, formatDay, formatMoney, type SiteLang } from "@/features/booking-site/pure";
import { sendEmail } from "@/features/email/email-service";
import { appendDepositEvent } from "./deposits";

const TEXT: Record<SiteLang, { subject: (v: string) => string; hello: (n: string) => string; done: string; villa: string; dates: string; code: string; total: string; paid: string; later: string; next: string }> = {
  en: { subject: (v) => `Your stay at ${v} is confirmed`, hello: (n) => `Hello ${n},`, done: "We received your payment and your stay is confirmed.", villa: "Villa", dates: "Dates", code: "Booking", total: "Price of the stay", paid: "Paid", later: "Left to pay", next: "The team will write to you before you arrive. Keep this letter." },
  ru: { subject: (v) => `Бронь подтверждена: ${v}`, hello: (n) => `Здравствуйте, ${n}!`, done: "Мы получили оплату, бронь подтверждена.", villa: "Вилла", dates: "Даты", code: "Номер брони", total: "Стоимость проживания", paid: "Оплачено", later: "Осталось оплатить", next: "Команда напишет вам перед приездом. Сохраните это письмо." },
  id: { subject: (v) => `Pemesanan Anda di ${v} telah dikonfirmasi`, hello: (n) => `Halo ${n},`, done: "Pembayaran Anda sudah kami terima dan pemesanan telah dikonfirmasi.", villa: "Vila", dates: "Tanggal", code: "Nomor pemesanan", total: "Harga menginap", paid: "Sudah dibayar", later: "Sisa pembayaran", next: "Tim kami akan menghubungi Anda sebelum kedatangan. Simpan email ini." },
};
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export async function mailStayConfirmed(deposit: DirectBookingDeposit, bookingCode: string): Promise<void> {
  if (!deposit.requestId || !deposit.organizationId) return;
  const db = requireDb();
  const [[f], events] = await Promise.all([
    db
      .select({ email: directBookingRequests.guestEmail, first: directBookingRequests.guestFirstName, hold: directBookingHolds, villa: villas.name, unit: villas.unitCode })
      .from(directBookingRequests)
      .innerJoin(directBookingHolds, eq(directBookingHolds.id, directBookingRequests.holdId))
      .innerJoin(villas, eq(villas.id, directBookingRequests.villaId))
      .where(and(eq(directBookingRequests.id, deposit.requestId), eq(directBookingRequests.organizationId, deposit.organizationId)))
      .limit(1),
    db.select({ type: directBookingDepositEvents.eventType, meta: directBookingDepositEvents.metadataJson }).from(directBookingDepositEvents).where(eq(directBookingDepositEvents.depositId, deposit.id)).orderBy(desc(directBookingDepositEvents.createdAt)),
  ]);
  if (!f || events.some((e) => e.type === "confirmation_mailed")) return;
  // The language the guest paid in.
  const lang = events.map((e) => asLang((e.meta as Record<string, unknown> | null)?.lang)).find(Boolean) ?? "en";
  const t = TEXT[lang];
  const villa = f.villa ?? f.unit;
  const later = f.hold.totalMinor - deposit.amountMinor;
  const money = (m: bigint) => formatMoney(m, f.hold.currency, lang);
  const rows: Array<[string, string]> = [
    [t.code, bookingCode],
    [t.villa, villa],
    [t.dates, `${formatDay(f.hold.checkIn, lang)} – ${formatDay(f.hold.checkOut, lang)}`],
    [t.total, money(f.hold.totalMinor)],
    [t.paid, money(deposit.amountMinor)],
    ...(later > 0n ? [[t.later, money(later)] as [string, string]] : []),
  ];
  const sent = await sendEmail({
    to: f.email,
    subject: t.subject(villa),
    organizationId: deposit.organizationId,
    text: [t.hello(f.first), "", t.done, "", ...rows.map(([k, v]) => `${k}: ${v}`), "", t.next].join("\n"),
    html: `<p>${esc(t.hello(f.first))}</p><p>${esc(t.done)}</p><table cellpadding="6">${rows.map(([k, v]) => `<tr><td>${esc(k)}</td><td><strong>${esc(v)}</strong></td></tr>`).join("")}</table><p>${esc(t.next)}</p>`,
  });
  await appendDepositEvent({
    depositId: deposit.id,
    organizationId: deposit.organizationId,
    eventType: sent.ok ? "confirmation_mailed" : "confirmation_not_mailed",
    actorType: "system",
    message: sent.ok ? "Confirmation sent to the guest" : sent.reason === "no_api_key" ? "No confirmation letter: email is not set up" : "The confirmation letter could not be sent",
  });
}
