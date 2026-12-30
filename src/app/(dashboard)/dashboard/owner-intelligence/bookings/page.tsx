import Link from "next/link";
import { StateDot, VillaThumb, WorkCard, WorkEmpty, WorkHead } from "@/components/dashboard/work-page";
import { ChannelName } from "@/components/channels/channel-mark";
import { PickLink } from "@/components/finance/pick-link";
import { CabinetGate } from "@/components/keystone/cabinet-gate";
import { UpdateCabinetsButton } from "@/components/owner-intelligence/insight-buttons";
import { SEEN, fromPlatform, seenSum, sourceName } from "@/components/owner-intelligence/seen";
import { requireCabinetAccess } from "@/features/keystone/access";
import { listOwnerBookingSummariesForOrg } from "@/features/owner-bookings/services";
import { getVillaHeroUrls } from "@/features/owner-portal/get-owner-insights";
import { listOwners } from "@/features/owners/services";
import { baliDate, stayDay } from "@/lib/stay-dates";

export const metadata = { title: "Bookings as owners see them" };
export const dynamic = "force-dynamic";

const PAGE = "/dashboard/owner-intelligence/bookings";
const SHOWN = 40;

export default async function BookingsOwnersSeePage({ searchParams }: { searchParams: Promise<{ owner?: string; when?: string; all?: string }> }) {
  const { allowed } = await requireCabinetAccess("owners");
  if (!allowed) return <CabinetGate cabinet="Owner insights" />;
  const sp = await searchParams;
  const [every, owners] = await Promise.all([listOwnerBookingSummariesForOrg(), listOwners()]);
  const owner = owners.find((o) => o.id === sp.owner);
  const past = sp.when === "past";
  const today = baliDate();
  const mine = owner ? every.filter((s) => s.ownerId === owner.id) : every;
  const ahead = mine.filter((s) => s.checkOut >= today).sort((a, b) => a.checkIn.localeCompare(b.checkIn));
  const over = mine.filter((s) => s.checkOut < today).sort((a, b) => b.checkIn.localeCompare(a.checkIn));
  const rows = past ? over : ahead;
  const shown = sp.all === "1" ? rows : rows.slice(0, SHOWN);
  const photos = await getVillaHeroUrls([...new Set(shown.flatMap((s) => (s.villaId ? [s.villaId] : [])))]).catch((): Record<string, string> => ({}));
  const nameOf = new Map(owners.map((o) => [o.id, o.displayName]));

  const href = (part: { owner?: string; when?: string; all?: string }) => {
    const q = new URLSearchParams();
    const next = { owner: owner?.id, when: past ? "past" : undefined, ...part };
    for (const [k, v] of Object.entries(next)) if (v) q.set(k, v);
    return q.size ? `${PAGE}?${q}` : PAGE;
  };
  const withBookings = owners.filter((o) => every.some((s) => s.ownerId === o.id));

  return (
    <div className="work">
      <WorkHead
        crumb={{ href: "/dashboard/owner-intelligence", label: "Owner insights" }}
        title="Bookings as owners see them"
        lead="The same list owners read in their cabinet. After you correct a booking or a payment, press the button so they see it too."
        actions={<UpdateCabinetsButton />}
      />
      {every.length === 0 ? (
        <WorkEmpty photo="villa-pool" title="Owners see no bookings yet">
          Link villas to their owners, then press &ldquo;Update what owners see&rdquo;. Bookings of those villas appear here and in the owner&rsquo;s cabinet.
        </WorkEmpty>
      ) : (
        <>
          <div className="see-tools">
            <nav className="work-seg" aria-label="Which bookings">
              <Link href={href({ when: undefined })} aria-current={!past ? "page" : undefined}>
                Now and next, {ahead.length}
              </Link>
              <Link href={href({ when: "past" })} aria-current={past ? "page" : undefined}>
                Past, {over.length}
              </Link>
            </nav>
            {withBookings.length > 1 && (
              <PickLink
                label="Owner"
                value={owner?.id ?? ""}
                options={[{ value: "", label: "All owners", href: href({ owner: undefined }) }, ...withBookings.map((o) => ({ value: o.id, label: o.displayName, href: href({ owner: o.id }) }))]}
              />
            )}
          </div>
          <WorkCard title={past ? "Past" : "Now and next"} count={rows.length}>
            {rows.length === 0 ? (
              <p className="case-none">{past ? "No finished bookings yet." : "Nothing is booked ahead."}</p>
            ) : (
              <ul className="stays seen">
                {shown.map((s) => {
                  const state = SEEN[s.publicStatus];
                  const sum = seenSum(s);
                  return (
                    <li key={s.id}>
                      <VillaThumb url={s.villaId ? photos[s.villaId] : undefined} code={s.villaCode} />
                      <div className="who">
                        <Link href={`${PAGE}/${s.id}`}>{s.villaName ?? s.villaCode ?? "Villa"}</Link>
                        <small>{[s.guestLabel, nameOf.get(s.ownerId) && `owner ${nameOf.get(s.ownerId)}`].filter(Boolean).join(", ")}</small>
                      </div>
                      <span className="when">
                        {stayDay(s.checkIn)} to {stayDay(s.checkOut)}
                        <small>{fromPlatform(s) ? <ChannelName name={sourceName(s)} /> : sourceName(s)}</small>
                      </span>
                      <span className="sum">
                        {sum && (
                          <>
                            {sum.value}
                            <small>{sum.note}</small>
                          </>
                        )}
                      </span>
                      <StateDot tone={state.tone}>{state.words}</StateDot>
                    </li>
                  );
                })}
              </ul>
            )}
            {rows.length > shown.length && (
              <p className="case-none">
                <Link href={href({ all: "1" })}>Show all {rows.length}</Link>
              </p>
            )}
          </WorkCard>
        </>
      )}
    </div>
  );
}
