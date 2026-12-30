import Link from "next/link";
import { notFound } from "next/navigation";
import { ChannelName } from "@/components/channels/channel-mark";
import { StateDot, WorkCard } from "@/components/dashboard/work-page";
import { CabinetGate } from "@/components/keystone/cabinet-gate";
import { UpdateBookingButton } from "@/components/owner-intelligence/insight-buttons";
import { SEEN, fromPlatform, seenSum, sourceName } from "@/components/owner-intelligence/seen";
import { requireOrgId } from "@/features/auth/require-org";
import { requireCabinetAccess } from "@/features/keystone/access";
import { buildOwnerBookingTimelineStatus } from "@/features/owner-bookings/calendar-pure";
import { formatOwnerRevenueExplanation } from "@/features/owner-bookings/revenue-pure";
import { getOwnerBookingSummaryById, listOwnerBookingBreakdowns } from "@/features/owner-bookings/services";
import { getVillaHeroUrls } from "@/features/owner-portal/get-owner-insights";
import { listOwners } from "@/features/owners/services";
import { formatMoneyMinor } from "@/lib/money";
import { notFoundUnlessUuid } from "@/lib/route-params";
import { stayDay } from "@/lib/stay-dates";

export const metadata = { title: "Booking as the owner sees it" };
export const dynamic = "force-dynamic";

export default async function BookingOwnerSeesPage({ params }: { params: Promise<{ id: string }> }) {
  const { allowed } = await requireCabinetAccess("owners");
  if (!allowed) return <CabinetGate cabinet="Owner insights" />;
  const { id } = await params;
  notFoundUnlessUuid(id);
  const organizationId = await requireOrgId();
  const s = await getOwnerBookingSummaryById(id, { organizationId });
  if (!s) notFound();
  const [lines, owners, photos] = await Promise.all([
    listOwnerBookingBreakdowns(s.id, { organizationId }),
    listOwners(),
    getVillaHeroUrls(s.villaId ? [s.villaId] : []).catch((): Record<string, string> => ({})),
  ]);
  const owner = owners.find((o) => o.id === s.ownerId);
  const shown = lines.filter((l) => l.ownerVisible);
  const hidden = lines.filter((l) => !l.ownerVisible);
  const told = buildOwnerBookingTimelineStatus({ publicStatus: s.publicStatus, sourceType: s.sourceType });
  const why = formatOwnerRevenueExplanation(s, shown);
  const state = SEEN[s.publicStatus];
  const sum = seenSum(s);
  const photo = s.villaId ? photos[s.villaId] : undefined;
  const source = s.bookingId ? `/dashboard/bookings/${s.bookingId}` : s.directBookingRequestId ? `/dashboard/direct-bookings/requests/${s.directBookingRequestId}` : null;

  const Lines = ({ rows }: { rows: typeof lines }) => (
    <ul className="money-lines">
      {rows.map((l, i) => (
        <li key={i} data-muted={l.direction === "neutral" || undefined}>
          <b>{l.label}</b>
          <span>
            {l.direction === "deduction" && l.amountMinor > 0n ? "−" : ""}
            {formatMoneyMinor(l.amountMinor, l.currency)}
          </span>
        </li>
      ))}
    </ul>
  );

  return (
    <div className="work case-page">
      <nav className="case-crumb" aria-label="Where you are">
        <Link href="/dashboard/owner-intelligence">Owner insights</Link>
        <Link href="/dashboard/owner-intelligence/bookings">Bookings as owners see them</Link>
        <span>{s.villaCode ?? "Booking"}</span>
      </nav>
      <section className="case">
        <div className="shot" style={photo ? { backgroundImage: `url(${JSON.stringify(photo)})` } : undefined}>
          <div className="glass">
            <b>{s.villaCode ?? s.villaName}</b>
            <span>{s.projectName}</span>
          </div>
        </div>
        <div className="body">
          <div className="top">
            <div>
              <h1>{s.villaName ?? s.villaCode ?? "Booking"}</h1>
              <p>
                <StateDot tone={state.tone}>{state.words}</StateDot>
                {owner && (
                  <span>
                    Seen by <Link href={`/dashboard/owners/${owner.id}`}>{owner.displayName}</Link>
                  </span>
                )}
              </p>
            </div>
            {sum && (
              <div className="sum">
                <b>{sum.value}</b>
                <span>{sum.note}</span>
              </div>
            )}
          </div>
          <dl className="case-facts">
            <div>
              <dt>Dates</dt>
              <dd>
                {stayDay(s.checkIn)} to {stayDay(s.checkOut)}
              </dd>
            </div>
            <div>
              <dt>Nights</dt>
              <dd>{s.nights}</dd>
            </div>
            <div>
              <dt>Guest</dt>
              <dd>{[s.guestLabel ?? "Not shown", s.guestCountry].filter((x) => x && x !== "—").join(", ")}</dd>
            </div>
            <div>
              <dt>Came from</dt>
              <dd>{fromPlatform(s) ? <ChannelName name={sourceName(s)} /> : sourceName(s)}</dd>
            </div>
          </dl>
          <div className="acts">
            <UpdateBookingButton bookingId={s.bookingId} requestId={s.directBookingRequestId} />
            {source && (
              <Link href={source} className="btn">
                Open the booking
              </Link>
            )}
            {s.statementHref && (
              <Link href={s.statementHref} className="btn">
                Open the statement
              </Link>
            )}
          </div>
        </div>
      </section>

      <div className="work-pair">
        <WorkCard title="What the owner reads">
          <div className="stmt-told">
            <h3>{told.headline}</h3>
            <p>{told.body}</p>
            <p>{why}</p>
          </div>
        </WorkCard>
        <WorkCard title="The money the owner sees">
          {shown.length === 0 ? <p className="case-none">No amounts yet. They appear once the booking is counted in finance.</p> : <Lines rows={shown} />}
          {hidden.length > 0 && (
            <>
              <h3 className="see-only">Only your team sees this</h3>
              <Lines rows={hidden} />
            </>
          )}
        </WorkCard>
      </div>
    </div>
  );
}
