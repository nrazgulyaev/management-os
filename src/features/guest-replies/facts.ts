import "server-only";

import { and, eq, isNull, or, sql } from "drizzle-orm";
import { requireDb, rowsOf } from "@/lib/db/client";
import { villaWifiCredentials } from "@/lib/db/schema/villa-guides";
import { listEmergencyContactsForGuest, listGuideSectionsForGuest, listNeighborhoodForGuest } from "@/features/villa-guides/services";
import { resolveListWithFallback } from "@/features/villa-guides/resolve-pure";
import { decryptForGuest } from "@/features/villa-guides/wifi-crypto";
import { googleMapsUrl, readCoordinates } from "@/features/villas/geo";
import { baliDate } from "@/features/availability/villa-availability";
import { isPlatformChannel } from "@/lib/db/schema/messaging";
import { isConfirmedGuest, parkingFrom, passwordAllowed, type TopicFacts } from "./answers-pure";
import { FACT_TOKEN_WIFI, holdsAccess, type DraftFact } from "./draft-pure";

/** What is stored about a conversation's villa and booking. The company always comes from the caller. */

export interface ThreadBooking {
  id: string;
  code: string;
  status: string;
  checkIn: string;
  checkOut: string;
  nights: number;
  adults: number | null;
  children: number | null;
}
export interface ThreadContext {
  organizationId: string;
  threadId: string;
  /** The conversation comes from a booking platform, which vouches for who the guest is. */
  fromPlatform: boolean;
  guestName: string | null;
  villa: { id: string; projectId: string; name: string; code: string; bedrooms: number | null; place: string | null; coordinates: unknown } | null;
  booking: ThreadBooking | null;
}

export async function threadContext(organizationId: string, threadId: string): Promise<ThreadContext | null> {
  const [r] = rowsOf<Record<string, unknown>>(
    await requireDb().execute(sql`
      select t.id, t.primary_channel, t.external_thread_id, t.subject,
             v.id as villa_id, v.project_id, v.name as villa_name, v.unit_code, v.bedrooms, v.coordinates, nullif(concat_ws(', ', p.area, p.location), '') as place,
             b.id as booking_id, b.booking_code, b.status, b.check_in::text as check_in, b.check_out::text as check_out, b.nights, b.adults, b.children
        from conversation_threads t
        left join bookings b on b.id = t.booking_id and b.organization_id = t.organization_id
        left join (villas v join projects p on p.id = v.project_id and p.organization_id = ${organizationId}) on v.id = coalesce(t.villa_id, b.villa_id)
       where t.id = ${threadId} and t.organization_id = ${organizationId}`),
  );
  if (!r) return null;
  const s = (k: string) => (r[k] === null || r[k] === undefined ? null : String(r[k]));
  const n = (k: string) => (r[k] === null || r[k] === undefined ? null : Number(r[k]));
  return {
    organizationId,
    threadId,
    fromPlatform: !!r.external_thread_id && isPlatformChannel(s("primary_channel") ?? ""),
    guestName: s("subject"),
    villa: r.villa_id
      ? { id: s("villa_id")!, projectId: s("project_id")!, name: s("villa_name") ?? "", code: s("unit_code") ?? "", bedrooms: n("bedrooms"), place: s("place"), coordinates: r.coordinates }
      : null,
    booking: r.booking_id
      ? { id: s("booking_id")!, code: s("booking_code")!, status: s("status")!, checkIn: s("check_in")!, checkOut: s("check_out")!, nights: n("nights") ?? 0, adults: n("adults"), children: n("children") }
      : null,
  };
}

/** Only times a person has stored. The program's own defaults are not a fact about the villa. */
async function storedTimes(organizationId: string, villaId: string): Promise<TopicFacts["times"]> {
  const [r] = rowsOf<{ check_in: string | null; check_out: string | null }>(
    await requireDb().execute(sql`
      select to_char(coalesce(l.check_in_from, t.default_checkin_time), 'HH24:MI') as check_in,
             to_char(coalesce(l.check_out_until, t.default_checkout_time), 'HH24:MI') as check_out
        from (select 1) one
        left join villa_listing_profiles l on l.villa_id = ${villaId} and l.organization_id = ${organizationId}
        left join org_turnover_policy t on t.organization_id = ${organizationId}`),
  );
  return r?.check_in && r.check_out ? { checkIn: r.check_in, checkOut: r.check_out } : null;
}

/** The network a guest would be shown. Null when there is none, or more than one to choose from. */
export async function wifiOf(villa: { id: string; projectId: string }): Promise<{ network: string; password: string } | null> {
  const w = villaWifiCredentials;
  const rows = await requireDb()
    .select()
    .from(w)
    .where(or(eq(w.villaId, villa.id), and(eq(w.projectId, villa.projectId), isNull(w.villaId))));
  const networks = resolveListWithFallback(rows);
  if (networks.length !== 1) return null;
  const [net] = networks;
  const password = net.passwordCiphertext ? (await decryptForGuest(net.passwordCiphertext)).plaintext : net.displayPassword;
  return password ? { network: net.networkName, password } : null;
}

/** Facts for an automatic answer. The password is read only when it may be given. */
export async function topicFacts(c: ThreadContext, today = baliDate()): Promise<TopicFacts> {
  if (!c.villa) return { wifi: null, address: null, times: null, parking: null };
  const at = readCoordinates(c.villa.coordinates);
  const [wifi, times, sections] = await Promise.all([
    c.fromPlatform && passwordAllowed(c.booking, today) ? wifiOf(c.villa) : null,
    storedTimes(c.organizationId, c.villa.id),
    listGuideSectionsForGuest({ villaId: c.villa.id, projectId: c.villa.projectId }),
  ]);
  return {
    wifi,
    address: at && isConfirmedGuest(c.booking, today) ? { place: c.villa.place, mapUrl: googleMapsUrl(at) } : null,
    times,
    parking: parkingFrom(sections.map((s) => ({ body: s.bodyMd }))),
  };
}

export interface DraftFacts {
  facts: DraftFact[];
  /** What a person should know is not in the draft, in plain words. */
  notes: string[];
}

/** Everything the draft may rely on. No codes, no passwords, no money, no other guests. */
export async function draftFacts(c: ThreadContext, question: string, today = baliDate()): Promise<DraftFacts> {
  const facts: DraftFact[] = [];
  const notes: string[] = [];
  const add = (label: string, text: string | null | undefined, href?: string) => {
    if (text?.trim()) facts.push({ id: `F${facts.length + 1}`, label, text: text.trim().slice(0, 1500), href });
  };
  const confirmed = isConfirmedGuest(c.booking, today);
  if (c.booking) {
    const b = c.booking;
    const people = [b.adults ? `${b.adults} adults` : null, b.children ? `${b.children} children` : null].filter(Boolean).join(", ");
    add("Booking", `Booking ${b.code}, status ${b.status.replace("_", " ")}. Arrival ${b.checkIn}, departure ${b.checkOut}, ${b.nights} nights${people ? `, ${people}` : ""}.`, `/dashboard/bookings/${b.id}`);
  } else notes.push("No booking is linked to this conversation.");
  if (c.villa) {
    const v = c.villa;
    const scope = { villaId: v.id, projectId: v.projectId };
    const [topic, sections, places, contacts, wifi, profile, knowledge] = await Promise.all([
      topicFacts(c, today),
      listGuideSectionsForGuest(scope),
      listNeighborhoodForGuest(scope),
      listEmergencyContactsForGuest(scope),
      wifiOf(v),
      listingFacts(c.organizationId, v.id),
      knowledgeFacts(c.organizationId, question),
    ]);
    add("Villa", `${v.name}${v.bedrooms ? `, ${v.bedrooms} bedrooms` : ""}${v.place ? `, ${v.place}` : ""}.`, `/dashboard/villas/${v.id}`);
    if (topic.times) add("Check-in and check-out times", `Check-in from ${topic.times.checkIn}. Check-out until ${topic.times.checkOut}.`);
    else notes.push("Check-in and check-out times are not stored for this villa.");
    if (topic.address) add("Villa location", `Map: ${topic.address.mapUrl}`);
    else notes.push(confirmed ? "The villa has no point on the map." : "The exact location is given only to a guest with a confirmed booking.");
    if (!wifi) notes.push("Wi-Fi for this villa is not stored, or there are several networks.");
    else if (c.fromPlatform && passwordAllowed(c.booking, today)) add("Villa Wi-Fi", `Network "${wifi.network}". Password: ${FACT_TOKEN_WIFI}`);
    else notes.push("The Wi-Fi password may be given from the day of arrival to a guest with a confirmed booking.");
    let hidden = false;
    for (const s of sections) {
      const lines = (s.bodyMd ?? "").split(/\n+/);
      const open = lines.filter((l) => !holdsAccess(l));
      hidden ||= open.length < lines.length;
      add(`Villa guide: ${s.title}`, open.join("\n"), "/dashboard/villa-guides/sections");
    }
    if (hidden) notes.push("The villa guide has lines about keys, doors or codes. They are never put into a draft.");
    if (profile) add("Listing card", profile, `/dashboard/villas/${v.id}`);
    for (const p of places.slice(0, 15)) add(`Nearby: ${p.name}`, [p.category, p.descriptionMd, p.distanceLabel, p.travelTimeLabel].filter(Boolean).join(". "));
    if (confirmed) for (const k of contacts.slice(0, 6)) add(`Contact: ${k.label}`, [k.phone, k.whatsapp].filter(Boolean).join(", "));
    for (const k of knowledge) add(`Knowledge base: ${k.name}`, k.text);
  } else notes.push("This conversation is not linked to a villa.");
  return { facts: facts.filter((f) => !holdsAccess(f.text) || f.text.includes(FACT_TOKEN_WIFI)), notes };
}

async function listingFacts(organizationId: string, villaId: string): Promise<string | null> {
  const [r] = rowsOf<{ summary: string | null; amenities: string[]; max_guests: number | null; house_rules: string | null }>(
    await requireDb().execute(sql`select summary, amenities, max_guests, house_rules from villa_listing_profiles where villa_id = ${villaId} and organization_id = ${organizationId}`),
  );
  if (!r) return null;
  const parts = [
    r.summary,
    r.max_guests ? `Up to ${r.max_guests} guests.` : null,
    r.amenities.length ? `Amenities: ${r.amenities.join(", ")}.` : null,
    r.house_rules ? `House rules: ${r.house_rules}` : null,
  ].filter((p): p is string => !!p && !holdsAccess(p));
  return parts.join("\n") || null;
}

/** Pieces of the company's own documents that share words with the question. */
async function knowledgeFacts(organizationId: string, question: string): Promise<Array<{ name: string; text: string }>> {
  const words = [...new Set(question.toLowerCase().match(/\p{L}{4,}/gu) ?? [])].slice(0, 12);
  if (words.length === 0) return [];
  return rowsOf<{ name: string; text: string }>(
    await requireDb().execute(sql`
      with q as (select to_tsquery('simple', ${words.join(" | ")}) as q)
      select d.filename as name, k.content as text
        from agent_knowledge_chunks k join agent_knowledge_documents d on d.id = k.document_id cross join q
       where k.organization_id = ${organizationId} and d.organization_id = ${organizationId} and to_tsvector('simple', k.content) @@ q.q
       order by ts_rank(to_tsvector('simple', k.content), q.q) desc limit 3`),
  );
}
