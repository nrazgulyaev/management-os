import { notFound } from "next/navigation";
import { StayShell } from "@/components/layout/stay-shell";
import { GuestShell } from "@/components/layout/guest-shell";
import { StayHome } from "@/components/stay/stay-home";
import { getStayCoverPhoto } from "@/features/guest-stays/cover-photo";
import { getArrivalInfo } from "@/features/guest-stays/arrival-info";
import { getTurnoverPolicy } from "@/features/operations/turnover-policy";
import { getCheckinByBooking } from "@/features/checkins/queries";
import { getKeyState } from "@/features/checkins/door-key";
import { StayCleaning } from "@/components/stay/stay-cleaning";
import { loadStayCleanings } from "@/features/operations/stay-cleaning";
import { baliDate } from "@/lib/stay-dates";
import { resolveGatedStay } from "@/features/guest-stays/gated-resolver";
import { RateLimitedView } from "@/components/stay/rate-limited";
import { listGuestVisibleSuggestionsForToken } from "@/features/guest-journey/services";
import {
  RecommendedNowList,
  type RecommendedSuggestion,
} from "@/components/stay/recommended-now";
import { buildSuggestionCta } from "@/features/guest-journey/suggestions-pure";
import type { SuggestionType } from "@/features/guest-journey/suggestions-pure";

export const metadata = { title: "Your stay" };
export const dynamic = "force-dynamic";

export default async function StayHomePage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;

  // Shared 3-block gate (rate-limit → verification redirect → resolve +
  // access-log). Factored into resolveGatedStay so every /stay/[token]
  // content page applies the SAME protection without drift.
  const gated = await resolveGatedStay(token, { eventType: "opened" });
  if (gated.kind === "rate_limited") {
    return <RateLimitedView blockedUntil={gated.blockedUntil} />;
  }
  if (gated.kind === "unavailable") {
    return <StayUnavailable reason={gated.reason} />;
  }

  const { summary } = gated;

  const villaLabel = summary.base.villaName ?? summary.base.villaCode ?? "Your villa";
  const basePath = `/stay/${token}`;
  const live = summary.base.status === "confirmed" || summary.base.status === "checked_in";
  const [photoUrl, clock, arrival, checkin, key, cleanings] = await Promise.all([
    getStayCoverPhoto(summary.base.villaId),
    getTurnoverPolicy(summary.base.organizationId),
    getArrivalInfo(summary.base.organizationId, summary.base.villaId),
    getCheckinByBooking(summary.base.bookingId),
    getKeyState(summary.base.organizationId, summary.base.bookingId),
    live
      ? loadStayCleanings({ ref: { bookingId: summary.base.bookingId }, organizationId: summary.base.organizationId, villaId: summary.base.villaId, checkIn: summary.base.checkIn, checkOut: summary.base.checkOut })
      : [],
  ]);

  // Pull up to 3 active suggestions for this stay token. CTA hrefs
  // generated server-side use the raw token; the client component
  // only sees the rewritten paths.
  const suggestionRows = await listGuestVisibleSuggestionsForToken(
    summary.base.tokenId,
    new Date(),
    3,
  );
  const recommended: RecommendedSuggestion[] = suggestionRows.map((s) => {
    const cta = buildSuggestionCta(
      (s.suggestionType as SuggestionType) ?? "info",
      token,
      null,
    );
    return {
      id: s.id,
      title: s.title,
      body: s.body,
      ctaHref: s.ctaHref ?? cta.ctaHref,
      ctaLabel: s.ctaLabel ?? cta.ctaLabel,
      suggestionType: s.suggestionType,
      priority: s.priority,
    };
  });

  return (
    <StayShell villaName={villaLabel} dates={`${summary.base.checkIn} → ${summary.base.checkOut}`} basePath={basePath}>
      <StayHome
        basePath={basePath}
        villaName={villaLabel}
        villaKnownFrom={summary.base.villaKnownFrom}
        place={summary.base.projectName === villaLabel ? null : summary.base.projectName}
        guestName={summary.base.guestDisplayName}
        photoUrl={photoUrl}
        checkIn={summary.base.checkIn}
        checkOut={summary.base.checkOut}
        checkInTime={clock.checkinTime}
        checkOutTime={clock.checkoutTime}
        today={baliDate()}
        wifiName={summary.wifi[0]?.networkName}
        coordinates={arrival.coordinates}
        driverAddress={summary.base.villaKnownFrom ? null : arrival.driverAddress}
        phone={summary.emergencyContacts[0]?.phone}
        checkInState={key.open ? "key" : checkin?.status === "code_issued" ? "approved" : checkin?.submittedAt ? "sent" : "todo"}
      >
        <StayCleaning days={cleanings} today={baliDate()} who={{ token }} />
        <RecommendedNowList suggestions={recommended} token={token} />
      </StayHome>
    </StayShell>
  );
}

function StayUnavailable({
  reason,
}: {
  reason: "invalid" | "expired" | "revoked" | "not_found";
}) {
  if (reason === "not_found") notFound();
  const labels: Record<
    "invalid" | "expired" | "revoked",
    { title: string; body: string }
  > = {
    invalid: {
      title: "Stay link not recognised",
      body: "We couldn't find a stay for this link. Please double-check the URL or contact your host.",
    },
    expired: {
      title: "This stay link has expired",
      body: "Your access window has closed. Reach out to your host if you still need access.",
    },
    revoked: {
      title: "Stay link no longer valid",
      body: "This link has been deactivated by your host. They'll send a fresh one if needed.",
    },
  };
  const copy = labels[reason];
  return (
    <GuestShell>
      <div className="rounded-xl border border-line-soft bg-surface p-6 md:p-10 mt-12 text-center">
        <h1 className="text-2xl font-medium text-ink">{copy.title}</h1>
        <p className="text-sm text-ink-secondary mt-3 max-w-md mx-auto">
          {copy.body}
        </p>
      </div>
    </GuestShell>
  );
}
