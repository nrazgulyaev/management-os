import Link from "next/link";
import { DbStatusNotice } from "@/components/admin/db-status";
import { FigureStrip, StateDot, VillaThumb, WorkCard, WorkEmpty, WorkHead, WorkLinks } from "@/components/dashboard/work-page";
import { CabinetGate } from "@/components/keystone/cabinet-gate";
import { byVillaAndMonth, conditionOf, monthOf, monthWord, newest, scoreOf } from "@/components/owner-intelligence/condition";
import { CheckVillasButton, PlanCallButton } from "@/components/owner-intelligence/insight-buttons";
import { requireOrgId } from "@/features/auth/require-org";
import { showTotals } from "@/features/finance/totals";
import { getLastRunByJobKey } from "@/features/jobs/services";
import { requireCabinetAccess } from "@/features/keystone/access";
import { listOwnerVillaHealthSnapshots } from "@/features/owner-intelligence/health-services";
import { listAdminReviews } from "@/features/owner-intelligence/reviews-services";
import { getVillaHeroUrls } from "@/features/owner-portal/get-owner-insights";
import { listOwnerIntel, type OwnerIntelRow } from "@/features/owners/owner-intel-service";
import { getOwnerChurnView } from "@/features/owners/retention-churn-service";
import { listVillas } from "@/features/villas/services";
import { formatMoneyMinor } from "@/lib/money";
import { stayDay, stayMoment } from "@/lib/stay-dates";

export const metadata = { title: "Owner insights" };
export const dynamic = "force-dynamic";

const villasWord = (n: number) => `${n} ${n === 1 ? "villa" : "villas"}`;
const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

function withUs(years: number | null): string | null {
  if (years === null) return null;
  if (years < 1) return "with us less than a year";
  const n = Math.floor(years);
  return `with us ${n} ${n === 1 ? "year" : "years"}`;
}

const money = (o: OwnerIntelRow, minor: bigint) => formatMoneyMinor(minor, o.currency, { compact: true });

export default async function OwnerInsightsPage() {
  const { allowed } = await requireCabinetAccess("owners");
  if (!allowed) return <CabinetGate cabinet="Owner insights" />;
  const organizationId = await requireOrgId();
  const [snapshots, reviews, villas, owners, lastLetter] = await Promise.all([
    listOwnerVillaHealthSnapshots({ organizationId }),
    listAdminReviews({ limit: 100 }),
    listVillas(),
    listOwnerIntel().catch(() => [] as OwnerIntelRow[]),
    getLastRunByJobKey("owner_intel_daily").catch(() => null),
  ]);

  const worried = owners.filter((o) => o.riskLevel !== "ok").sort((a, b) => (a.riskLevel === b.riskLevel ? b.villaCount - a.villaCount : a.riskLevel === "flag" ? -1 : 1));
  const [photos, reasons] = await Promise.all([
    getVillaHeroUrls(villas.map((v) => v.id)).catch((): Record<string, string> => ({})),
    Promise.all(worried.slice(0, 12).map((o) => getOwnerChurnView(o.id, o.villaIds).catch(() => null))),
  ]);

  const villaById = new Map(villas.map((v) => [v.id, v]));
  const condition = [...byVillaAndMonth(snapshots).values()].map(newest).filter((s) => villaById.has(s.villaId)).sort((a, b) => (scoreOf(a) ?? 999) - (scoreOf(b) ?? 999));
  const fine = condition.filter((s) => conditionOf(s.healthStatus).tone === "ok").length;
  const booked = mean(condition.flatMap((s) => (s.occupancyRate === null ? [] : [Number(s.occupancyRate) <= 1.5 ? Number(s.occupancyRate) * 100 : Number(s.occupancyRate)])));
  const rated = reviews.filter((r) => r.rating !== null && r.status !== "draft");
  const rating = mean(rated.map((r) => r.rating!));
  const unhappy = reviews.filter((r) => r.sentiment === "negative" || (r.rating ?? 5) < 3.5);
  const month = condition.map(monthOf).sort().at(-1);

  const currency = owners.find((o) => o.ytdNetMinor > 0n)?.currency ?? "IDR";
  const earners = owners.filter((o) => o.ytdNetMinor > 0n && o.currency === currency).sort((a, b) => (b.ytdNetMinor > a.ytdNetMinor ? 1 : -1));
  const others = owners.filter((o) => o.ytdNetMinor > 0n && o.currency !== currency);
  const total = earners.reduce((sum, o) => sum + o.ytdNetMinor, 0n);
  const quotes = [...unhappy, ...reviews.filter((r) => !unhappy.includes(r))].filter((r) => r.text).slice(0, 3);

  const letter =
    lastLetter && (lastLetter.status === "success" || lastLetter.status === "partial_success")
      ? `The morning summary was sent ${stayMoment(lastLetter.startedAt)}.`
      : lastLetter
        ? "The last morning summary was not sent."
        : "";

  return (
    <div className="work">
      <WorkHead
        crumb={{ href: "/dashboard/owners", label: "Owners" }}
        title="Owner insights"
        lead={`Who may be unhappy and why, and how each villa is doing. ${letter}`}
        actions={villas.length > 0 && <CheckVillasButton />}
      />
      <DbStatusNotice />

      {owners.length === 0 && condition.length === 0 ? (
        <WorkEmpty photo="villa-hillside" title="Nothing to compare yet" actions={<Link href="/dashboard/owners" className="btn btn-primary">Add an owner</Link>}>
          Add owners and link their villas. After the first month you see here whose income falls, which villa gets worse and who to call.
        </WorkEmpty>
      ) : (
        <>
          <FigureStrip
            lead={{
              label: "Owners we need not worry about",
              value: `${owners.length - worried.length} of ${owners.length}`,
              share: owners.length ? (owners.length - worried.length) / owners.length : 0,
              sub: worried.length > 0 ? `${worried.length} ${worried.length === 1 ? "needs" : "need"} a call` : "Nobody has a reason to complain",
            }}
            rest={[
              { label: "Villas in good shape", value: condition.length ? `${fine} of ${condition.length}` : "Not checked", sub: month ? `in ${monthWord(month, true)}` : "press Check all villas now", tone: fine < condition.length ? "warn" : undefined },
              { label: "Nights booked", value: booked === null ? "No data" : `${Math.round(booked)}%`, sub: "all villas on average" },
              { label: "Guest rating", value: rating === null ? "No reviews" : rating.toFixed(1), sub: unhappy.length ? `${unhappy.length} unhappy of ${reviews.length} ${reviews.length === 1 ? "review" : "reviews"}` : `${reviews.length} ${reviews.length === 1 ? "review" : "reviews"}`, tone: unhappy.length ? "danger" : undefined },
            ]}
          />

          {worried.length > 0 && (
            <ul className="stay-panels">
              {worried.map((o, i) => {
                const why = reasons[i]?.breakdown.contributions ?? [];
                const photo = o.villaIds.map((v) => photos[v]).find(Boolean);
                return (
                  <li key={o.id} className="stay-panel">
                    <div className="shot" style={photo ? { backgroundImage: `url(${JSON.stringify(photo)})` } : undefined}>
                      <div className="glass">
                        <b>{o.villaCodes[0] ?? "No villa"}</b>
                        {o.villaCodes.length > 1 && <span>and {o.villaCodes.length - 1} more</span>}
                      </div>
                    </div>
                    <div className="body">
                      <div className="top">
                        <div className="who">
                          <h3>
                            <Link href={`/dashboard/owners/${o.id}?tab=churn`}>{o.displayName}</Link>
                          </h3>
                          <p>{[o.nationality, villasWord(o.villaCount), withUs(o.tenureYears)].filter(Boolean).join(", ")}</p>
                        </div>
                        <StateDot tone={o.riskLevel === "flag" ? "danger" : "warn"}>{o.riskLevel === "flag" ? "Needs attention" : "Keep an eye on it"}</StateDot>
                      </div>
                      {why.length > 0 && (
                        <ul className="todo">
                          {why.map((c) => (
                            <li key={c.kind} data-tone={c.level === "flag" ? "danger" : "warn"}>
                              <b>{c.label}</b>
                              <p>{c.reason}</p>
                            </li>
                          ))}
                        </ul>
                      )}
                      <div className="acts between">
                        <span>{o.monthlyRunRateMinor > 0n ? `Receives about ${money(o, o.monthlyRunRateMinor)} a month` : "No payouts this year yet"}</span>
                        <PlanCallButton ownerId={o.id} />
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}

          {(earners.length > 0 || quotes.length > 0) && (
            <div className="work-pair" data-single={earners.length === 0 || quotes.length === 0 || undefined}>
              {earners.length > 0 && (
                <WorkCard title="Who earns the most" note={`Payouts in ${new Date().getFullYear()}, after fees and costs`}>
                  <ul className="cost-bars tall">
                    {earners.slice(0, 8).map((o) => (
                      <li key={o.id}>
                        <Link href={`/dashboard/owners/${o.id}`}>
                          <u style={{ width: `${(Number(o.ytdNetMinor) / Number(earners[0]!.ytdNetMinor)) * 100}%` }} aria-hidden />
                          <span>
                            {o.displayName}
                            <small>{[villasWord(o.villaCount), withUs(o.tenureYears), `${Math.round((Number(o.ytdNetMinor) / Number(total)) * 100)}% of all`].filter(Boolean).join(", ")}</small>
                          </span>
                          <b>{money(o, o.ytdNetMinor)}</b>
                        </Link>
                      </li>
                    ))}
                  </ul>
                  {others.length > 0 && <p className="case-none">In other currencies: {showTotals(others.map((o) => ({ amountMinor: o.ytdNetMinor, currency: o.currency })))}.</p>}
                </WorkCard>
              )}
              {quotes.length > 0 && (
                <WorkCard title="What guests say" aside={<Link href="/dashboard/owner-intelligence/reviews">All reviews</Link>}>
                  <ul className="said-by">
                    {quotes.map((r) => (
                      <li key={r.id} data-bad={unhappy.includes(r) || undefined}>
                        <b>{r.rating === null ? "" : r.rating.toFixed(1)}</b>
                        <div>
                          <p>{r.text}</p>
                          <small>{[r.reviewerDisplayName ?? "Guest", r.villaCode, r.reviewDate ? stayDay(String(r.reviewDate)) : null].filter(Boolean).join(", ")}</small>
                        </div>
                      </li>
                    ))}
                  </ul>
                </WorkCard>
              )}
            </div>
          )}

          <WorkCard title="How the villas are doing" count={condition.length || undefined} note="Out of 100: nights booked, reviews and repairs" aside={condition.length > 0 && <Link href="/dashboard/owner-intelligence/health">By month</Link>}>
            {condition.length === 0 ? (
              <p className="case-none">No villa has been checked yet. Press &ldquo;Check all villas now&rdquo; above.</p>
            ) : (
              <ul className="stays condition">
                {condition.map((s) => {
                  const v = villaById.get(s.villaId)!;
                  const c = conditionOf(s.healthStatus);
                  const score = scoreOf(s);
                  const occ = s.occupancyRate === null ? null : Number(s.occupancyRate) * (Number(s.occupancyRate) <= 1.5 ? 100 : 1);
                  return (
                    <li key={s.id}>
                      <VillaThumb url={photos[v.id]} code={v.unitCode} />
                      <div className="who">
                        <Link href={`/dashboard/owner-intelligence/health/${v.id}`}>{v.name ?? v.unitCode}</Link>
                        <small>{[v.name && v.unitCode, v.projectName].filter(Boolean).join(", ")}</small>
                      </div>
                      <div className="score" data-tone={c.tone}>
                        <b>{score ?? "?"}</b>
                        <i aria-hidden>
                          <u style={{ width: `${score ?? 0}%` }} />
                        </i>
                      </div>
                      <span className="said">
                        <span>{occ === null ? "Nights not counted" : `${Math.round(occ)}% of nights booked`}</span>
                        <span>
                          {[s.maintenanceTicketsOpen > 0 ? `${s.maintenanceTicketsOpen} open ${s.maintenanceTicketsOpen === 1 ? "repair" : "repairs"}` : "no open repairs", s.averageReviewRating !== null ? `rating ${Number(s.averageReviewRating).toFixed(1)}` : null].filter(Boolean).join(", ")}
                        </span>
                      </span>
                      <StateDot tone={c.tone}>{c.words}</StateDot>
                    </li>
                  );
                })}
              </ul>
            )}
          </WorkCard>
        </>
      )}

      <WorkLinks
        label="What owners see in their cabinet"
        links={[
          { href: "/dashboard/owner-intelligence/bookings", label: "Bookings as owners see them" },
          { href: "/dashboard/owner-intelligence/calendar", label: "Calendar as owners see it" },
          { href: "/dashboard/owner-intelligence/revenue", label: "Where the money comes from" },
          { href: "/dashboard/owner-intelligence/preferences", label: "What each owner chose to see" },
        ]}
      />
    </div>
  );
}
