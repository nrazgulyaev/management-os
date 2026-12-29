import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { StayShell } from "@/components/layout/stay-shell";
import { OnlineCheckIn, type AdultDoc } from "@/components/stay/online-check-in";
import { getGuestStaySummaryByToken } from "@/features/guest-stays/services";
import { getStayCoverPhoto } from "@/features/guest-stays/cover-photo";
import { recordStayAccessEvent } from "@/features/guest-stays/access-log";
import { canAccessStayWithoutVerification } from "@/features/guest-stays/verification";
import { hashStayToken } from "@/features/guest-stays/token";
import { rateLimitStayTokenAccess } from "@/features/guest-stays/rate-limit";
import { MarkdownBlock } from "@/components/stay/markdown-block";
import { RateLimitedView } from "@/components/stay/rate-limited";
import { RevealSecretButton } from "@/components/stay/reveal-button";
import { getCheckinByBooking, getGuestIdMap } from "@/features/checkins/queries";
import { getKeyState } from "@/features/checkins/door-key";
import { loadStayTimes } from "@/features/stay-times/store";
import { DEFAULT_CHECK_IN } from "@/features/guest-journey/rules-pure";
import { requireDb } from "@/lib/db/client";
import { loadSubject, listIdentityDocs } from "@/lib/identity-docs/core";
import { getIdentityStorage } from "@/lib/identity-docs/storage";
import { baliClock } from "@/features/stay-times/stay-times-pure";
import { baliDate } from "@/lib/stay-dates";

export const metadata = { title: "Check-in" };
export const dynamic = "force-dynamic";

export default async function CheckInPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const hdrs = await headers();
  const ip = hdrs.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null;

  const rl = await rateLimitStayTokenAccess({ tokenPrefix: token.slice(0, 8), ip });
  if (!rl.allowed) return <RateLimitedView blockedUntil={rl.blockedUntil.toISOString()} />;

  const access = await canAccessStayWithoutVerification({ tokenHash: hashStayToken(token) });
  if (!access.allowed) redirect(`/stay/${token}/verify`);

  const result = await getGuestStaySummaryByToken(token);
  if (!result.ok) notFound();
  const { summary } = result;
  const { base } = summary;
  await recordStayAccessEvent({
    guestStayTokenId: base.tokenId,
    bookingId: base.bookingId,
    eventType: "guide_opened",
    ip,
    userAgent: hdrs.get("user-agent") ?? null,
    metadata: { section: "check_in" },
  });

  // Org and booking come from the verified token.
  const db = requireDb();
  const subject = await loadSubject(db, base.organizationId, "guest", base.bookingId);
  const [docs, scans, checkin, key, times, photoUrl] = await Promise.all([
    subject ? listIdentityDocs(db, base.organizationId, "guest", base.bookingId) : [],
    getGuestIdMap([base.bookingId]),
    getCheckinByBooking(base.bookingId),
    getKeyState(base.organizationId, base.bookingId),
    loadStayTimes(base.organizationId, [base.bookingId]),
    getStayCoverPhoto(base.villaId),
  ]);
  const time = times[base.bookingId];
  const adults = subject?.adults ?? 1;
  const adultDocs: AdultDoc[] = docs
    .filter((d) => d.slot < adults)
    .map((d) => ({
      slot: d.slot,
      ok: d.effectiveStatus === "submitted" || d.effectiveStatus === "verified",
      checked: d.effectiveStatus === "verified",
      problem: d.effectiveStatus === "rejected" ? (d.reviewReason ?? "the photo did not work.") : d.effectiveStatus === "expired" ? "this document is out of date." : null,
    }));
  const arrivalSection = summary.sections.find((s) => s.sectionKey === "check_in");
  const villaName = base.villaName ?? base.villaCode ?? "Your villa";
  const sent = !["not_started", "in_progress"].includes(checkin?.status ?? "not_started");

  return (
    <StayShell villaName={villaName} dates={`${base.checkIn} → ${base.checkOut}`} basePath={`/stay/${token}`}>
      <OnlineCheckIn
        token={token}
        backHref={`/stay/${token}`}
        villaName={villaName}
        photoUrl={photoUrl}
        checkIn={base.checkIn}
        checkOut={base.checkOut}
        today={baliDate()}
        readyFrom={time?.checkInFrom ?? DEFAULT_CHECK_IN}
        adults={adults}
        guests={checkin?.guestCount ?? Math.max(1, base.guestsCount)}
        docs={adultDocs}
        scannedAtDesk={Boolean(scans[base.bookingId])}
        uploads={subject !== null && getIdentityStorage().configured}
        arrival={time?.arrival.at ? baliClock(time.arrival.at) : null}
        sent={sent || (!key.open && key.why === "ended")}
        here={base.status === "checked_in"}
        keyState={key}
        phone={summary.emergencyContacts[0]?.phone ?? null}
        doorCode={key.open ? <RevealSecretButton token={token} kind="lock" hiddenLabel="Show the door code" /> : null}
      >
        {arrivalSection && (
          <section className="ci-card ci-how">
            <h2>{arrivalSection.title}</h2>
            <MarkdownBlock source={arrivalSection.bodyMd} />
          </section>
        )}
      </OnlineCheckIn>
    </StayShell>
  );
}
