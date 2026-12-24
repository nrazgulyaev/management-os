import { stayMoment } from "@/lib/stay-dates";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { StayShell } from "@/components/layout/stay-shell";
import { StayHeader } from "@/components/stay/stay-ui";
import { Badge } from "@/components/ui/badge";
import { getGuestStaySummaryByToken } from "@/features/guest-stays/services";
import { rateLimitStayTokenAccess } from "@/features/guest-stays/rate-limit";
import { canAccessStayWithoutVerification } from "@/features/guest-stays/verification";
import { hashStayToken } from "@/features/guest-stays/token";
import { RateLimitedView } from "@/components/stay/rate-limited";
import { listFulfilmentsForStayToken } from "@/features/service-fulfilment/services";
import {
  guestFacingFulfilmentStatus,
  type FulfilmentStatus,
} from "@/features/service-fulfilment/status-pure";

export const metadata = { title: "Your service orders" };
export const dynamic = "force-dynamic";

export default async function GuestServiceOrdersPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  const hdrs = await headers();
  const ip = hdrs.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null;

  // Rate limit before any DB work (mirrors `/stay/[token]`).
  const tokenPrefix = token.slice(0, 8);
  const rl = await rateLimitStayTokenAccess({ tokenPrefix, ip });
  if (!rl.allowed) {
    return <RateLimitedView blockedUntil={rl.blockedUntil.toISOString()} />;
  }

  // Verification gate (v9G): an unverified token must not browse orders.
  const tokenHash = hashStayToken(token);
  const access = await canAccessStayWithoutVerification({ tokenHash });
  if (!access.allowed) {
    redirect(`/stay/${token}/verify`);
  }

  const result = await getGuestStaySummaryByToken(token);
  if (!result.ok) notFound();
  const stay = result.summary.base;
  const villaLabel = stay.villaName ?? stay.villaCode ?? "Your villa";
  const rows = await listFulfilmentsForStayToken(stay.tokenId);
  return (
    <StayShell
      basePath={`/stay/${token}`}
      villaName={villaLabel}
      dates={`${stay.checkIn} → ${stay.checkOut}`}
    >
      <div className="flex flex-col gap-8">
        <StayHeader title="Your orders" backHref={`/stay/${token}/services`} lead="Status and time of every service you ordered." />
        <section className="flex flex-col gap-3">
          {rows.length === 0 ? (
            <p className="stay-empty">
              No orders yet.
            </p>
          ) : (
            <ul className="rounded-md border border-line-soft bg-surface divide-y divide-line-soft">
              {rows.map(({ fulfilment, service }) => {
                const guest = guestFacingFulfilmentStatus(
                  fulfilment.status as FulfilmentStatus,
                );
                return (
                  <li key={fulfilment.id} className="px-4 py-3">
                    <Link
                      href={`/stay/${token}/services/orders/${fulfilment.id}`}
                      className="flex items-center justify-between gap-3"
                    >
                      <div className="flex flex-col">
                        <span className="text-sm text-ink">
                          {service?.name ?? "Service"}
                        </span>
                        <span className="text-[11px] text-ink-tertiary">
                          {fulfilment.scheduledFor
                            ? `Scheduled ${stayMoment(fulfilment.scheduledFor)}`
                            : "Awaiting schedule"}
                        </span>
                      </div>
                      <Badge tone={guest.tone}>{guest.label}</Badge>
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>
    </StayShell>
  );
}
