import Link from "next/link";
import { notFound } from "next/navigation";
import { StateDot, WorkCard, WorkHead, type Tone } from "@/components/dashboard/work-page";
import { CheckinApproveButton } from "@/components/front-office/checkin-approve-button";
import { DeskPassport, HandOverKey, type DeskAdult } from "@/components/front-office/desk-check-in";
import { requireOrgId } from "@/features/auth/require-org";
import { getBookingDetail } from "@/features/bookings/booking-detail-queries";
import { currentReadiness } from "@/features/checkins/door-key";
import { getCheckinByBooking, getGuestIdMap } from "@/features/checkins/queries";
import { readinessBlocksCheckin } from "@/features/checkins/readiness";
import { getActiveStubLockForBooking } from "@/features/guest-stays/smart-lock-stub";
import { getVillaHeroUrls } from "@/features/owner-portal/get-owner-insights";
import { loadStayTimes } from "@/features/stay-times/store";
import { timeLine } from "@/features/stay-times/stay-times-pure";
import { requireDb } from "@/lib/db/client";
import { safeQuery } from "@/lib/development/safe-query";
import { listIdentityDocs } from "@/lib/identity-docs/core";
import { IDENTITY_DOC_TYPE_LABEL, type IdentityDocType } from "@/lib/identity-docs/rules";
import { notFoundUnlessUuid } from "@/lib/route-params";
import { baliDate, nightsBetween, stayDay } from "@/lib/stay-dates";

export const metadata = { title: "Check-in" };
export const dynamic = "force-dynamic";

const VILLA: Record<string, { tone: Tone; words: string }> = {
  ready: { tone: "ok", words: "The villa is ready" },
  occupied: { tone: "warn", words: "The previous guests are still inside" },
  cleaning: { tone: "warn", words: "The villa is being cleaned" },
  inspection: { tone: "warn", words: "The cleaning is being checked" },
  dirty: { tone: "danger", words: "The villa is not cleaned yet" },
  out_of_order: { tone: "danger", words: "The villa is out of order" },
  maintenance_block: { tone: "danger", words: "The villa is closed for repairs" },
};

const country = new Intl.DisplayNames(["en"], { type: "region" });
const typeLabel = (t: string) => IDENTITY_DOC_TYPE_LABEL[t as IdentityDocType] ?? "Document";
const party = (n: number, one: string, many: string) => (n > 0 ? `${n} ${n === 1 ? one : many}` : null);

/** Check-in at the desk on one screen: the passports, the villa, the key. */
export default async function CheckinPage({ params }: { params: Promise<{ bookingId: string }> }) {
  const { bookingId } = await params;
  notFoundUnlessUuid(bookingId);
  const b = await getBookingDetail(bookingId);
  if (!b) notFound();

  const org = await requireOrgId();
  const db = requireDb();
  const [docs, scans, readiness, checkin, lock, photos, times] = await Promise.all([
    listIdentityDocs(db, org, "guest", bookingId),
    getGuestIdMap([bookingId]),
    currentReadiness(db, b.villaId),
    getCheckinByBooking(bookingId),
    getActiveStubLockForBooking(bookingId),
    getVillaHeroUrls([b.villaId]).catch((): Record<string, string> => ({})),
    safeQuery("checkin.stayTimes", loadStayTimes(org, [bookingId]), {}),
  ]);

  const scan = scans[bookingId];
  const adults: DeskAdult[] = Array.from({ length: Math.max(1, b.adults ?? 1) }, (_, slot) => {
    const doc = docs.find((d) => d.slot === slot);
    // The first adult is who booked; the other names are on the passports only.
    const title = slot === 0 ? (scan?.fullName ?? b.guestName ?? "First adult") : `Adult ${slot + 1}`;
    if (doc) {
      const facts = [typeLabel(doc.docType), doc.country ? country.of(doc.country) : null, doc.expiryDate ? `until ${stayDay(doc.expiryDate)} ${doc.expiryDate.slice(0, 4)}` : null];
      const state = doc.effectiveStatus === "verified" ? "checked" : doc.effectiveStatus === "submitted" ? "sent" : "bad";
      if (state !== "bad" || !(slot === 0 && scan)) {
        return { slot, title, docId: doc.id, facts: facts.filter(Boolean).join(", "), state, problem: doc.effectiveStatus === "expired" ? "This document is out of date." : doc.reviewReason };
      }
    }
    if (slot === 0 && scan) {
      const facts = [typeLabel(scan.docType), scan.nationality, scan.expiresAt ? `until ${stayDay(scan.expiresAt)} ${scan.expiresAt.slice(0, 4)}` : null];
      return { slot, title, docId: null, facts: facts.filter(Boolean).join(", "), state: scan.status === "approved" ? "checked" : "scanned", problem: null };
    }
    return { slot, title, docId: null, facts: "", state: "none", problem: null };
  });
  const missing = adults.filter((a) => a.state === "none" || a.state === "bad").length;

  const here = b.status === "checked_in";
  const today = baliDate();
  const early = !here && today < b.checkIn;
  const villaName = b.villaName ?? b.villaCode ?? "Villa";
  const villa = here ? { tone: "ok" as Tone, words: "The guest is in the villa" } : (VILLA[readiness ?? ""] ?? { tone: "quiet" as Tone, words: "Nobody marked the villa as ready" });
  const blocked = !here && readinessBlocksCheckin(readiness);
  const time = times[bookingId];
  const arrives = time ? timeLine("arrival", b.checkIn, time) : null;
  const issued = checkin?.status === "code_issued" ? (lock?.codeDisplay ?? null) : null;
  const nights = nightsBetween(b.checkIn, b.checkOut);

  return (
    <div className="work">
      <WorkHead
        crumb={{ href: "/dashboard/front-office/arrivals", label: "Arrivals" }}
        title={here ? (b.guestName ?? "Guest") : `Check in ${b.guestName ?? "the guest"}`}
        lead={`${villaName}, ${stayDay(b.checkIn)} to ${stayDay(b.checkOut)}, booking ${b.bookingCode}`}
        actions={
          <Link href={`/dashboard/bookings/${bookingId}`} className="btn btn-secondary btn-sm">
            Open the booking
          </Link>
        }
      />
      <div className="ci-desk">
        <div className="col">
          <WorkCard
            title={adults.length === 1 ? "Passport" : "Passports"}
            note={missing === 0 ? "Everything is here." : `${missing} of ${adults.length} still to photograph.`}
          >
            <ul className="ci-adults" data-n={Math.min(adults.length, 3)}>
              {adults.map((a) => (
                <DeskPassport key={a.slot} bookingId={bookingId} adult={a} locked={!here && b.status !== "confirmed"} />
              ))}
            </ul>
          </WorkCard>
          <dl className="ci-stay">
            <div>
              <dt>Arrives</dt>
              <dd>{arrives?.text.replace(/^at /, "") ?? "Time not known"}</dd>
            </div>
            <div>
              <dt>Stays</dt>
              <dd>
                {nights} {nights === 1 ? "night" : "nights"}
              </dd>
            </div>
            <div>
              <dt>Party</dt>
              <dd>{[party(b.adults ?? 0, "adult", "adults"), party(b.children ?? 0, "child", "children")].filter(Boolean).join(", ") || "Not filled in"}</dd>
            </div>
            <div>
              <dt>Phone</dt>
              <dd>{b.guestPhone ? <a href={`tel:${b.guestPhone}`}>{b.guestPhone}</a> : "No number"}</dd>
            </div>
          </dl>
        </div>

        <aside className="ci-hand" data-done={issued && here ? "" : undefined}>
          <div className="shot" style={{ backgroundImage: `url(${photos[b.villaId] ? JSON.stringify(photos[b.villaId]) : "/os/bands/villa-pool.webp"})` }}>
            <b>{villaName}</b>
          </div>
          <div className="txt">
            <StateDot tone={villa.tone}>{villa.words}</StateDot>
            {issued && here ? (
              <>
                <h2>Door code</h2>
                <div className="ci-code">{issued}</div>
                <p>The guest sees the same code in the guest cabinet until check-out.</p>
              </>
            ) : !here && b.status !== "confirmed" ? (
              <>
                <h2>Not possible now</h2>
                <p>{b.status === "tentative" ? "Confirm the booking first, then check the guest in." : "This booking is closed."}</p>
              </>
            ) : early ? (
              <>
                <h2>{checkin?.status === "code_issued" ? `Ready for ${stayDay(b.checkIn)}` : `Arrives on ${stayDay(b.checkIn)}`}</h2>
                <p>
                  {checkin?.status === "code_issued"
                    ? "The check-in is approved. The guest will see the door code on the arrival day, once the villa is ready."
                    : checkin?.status === "submitted"
                      ? "The guest checked in online. Look at the passports and approve it now, so nothing is left for the arrival day."
                      : "The guest has not checked in online yet. You can add the passports now."}
                </p>
                {checkin?.status === "submitted" && <CheckinApproveButton bookingId={bookingId} />}
              </>
            ) : (
              <HandOverKey bookingId={bookingId} blocked={blocked} missing={missing} here={here} approved={issued !== null} />
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}
