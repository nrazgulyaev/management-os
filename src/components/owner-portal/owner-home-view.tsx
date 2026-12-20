/**
 * Owner-portal home (2026-12 redesign, "clean dashboards").
 * Presentational only: the page loads `getOwnerHome` (scoped to the
 * signed-in owner) and passes it in.
 */
import * as React from "react";
import Link from "next/link";
import { Ring } from "@/components/dashboard/overview-charts";
import { UpcomingList } from "@/components/owner-portal/upcoming-list";
import { OwnerQuickActions } from "@/components/owner-portal/owner-quick-actions";
import type { OwnerHome } from "@/features/owner-portal/get-home";
import type { OwnerVillaOption } from "@/features/owner-portal/engagement-types";
import { usdCompactMajor as fmtUsd } from "@/features/owner-portal/owner-home-math";

function fmtDay(iso: string): string {
  const d = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return iso;
  return d
    .toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" })
    .toUpperCase();
}

export function OwnerHomeView({
  ownerName,
  dateLine,
  year,
  home,
}: {
  ownerName: string;
  /** e.g. "Saturday, 19 December 2026" */
  dateLine: string;
  year: number;
  home: OwnerHome;
}) {
  const monthly = home.monthlyNet ?? [];
  const stats = home.stats ?? null;
  const maxNet = Math.max(1, ...monthly.map((m) => m.netUsd));
  const hasChart = monthly.some((m) => m.netUsd > 0);
  const upcomingCount = home.upcoming.length;

  const narrative = home.pendingStatement ? (
    <>
      Your <strong>{home.pendingStatement.periodLabel}</strong> statement is ready for
      your review — net <strong>{fmtUsd(home.pendingStatement.netUsd)}</strong>.
      {upcomingCount > 0
        ? ` ${upcomingCount} arrival${upcomingCount === 1 ? "" : "s"} over the next 14 days.`
        : ""}
    </>
  ) : home.ytdNetUsd > 0 ? (
    <>
      You&rsquo;re all caught up. Your villas have paid out{" "}
      <strong>{fmtUsd(home.ytdNetUsd)}</strong> so far in {year}.
      {upcomingCount > 0 ? ` ${upcomingCount} upcoming over the next 14 days.` : ""}
    </>
  ) : (
    <>Welcome to your portfolio. Your first statement will appear here once your operator generates it.</>
  );

  const villaOptions: OwnerVillaOption[] = home.villas.map((v) => ({
    id: v.id,
    label: v.code && v.code !== "—" ? `${v.code} · ${v.name}` : v.name,
  }));

  return (
    <div className="flex flex-col gap-3.5">
      <header className="mb-3">
        <div className="text-[12.5px] text-ink-tertiary">{dateLine}</div>
        <h1 className="text-[34px] leading-tight font-medium tracking-[-0.03em] mt-1 mb-0">
          Welcome back, {ownerName.split(/\s+/)[0]}. <em>Here is how your villas are doing.</em>
        </h1>
        <p className="text-[14px] text-ink-secondary mt-2 mb-0 max-w-[760px]">{narrative}</p>
      </header>

      {/* Hero: net payouts (dark) · statement + occupancy */}
      <div className="grid grid-cols-1 gap-3.5 lg:grid-cols-[1.55fr_1fr]">
        <div
          className="relative overflow-hidden rounded-[var(--r-card-lg,20px)] p-6 text-white flex flex-col"
          style={{ background: "var(--gradient-ink-deep)" }}
        >
          <div
            aria-hidden="true"
            className="absolute rounded-full pointer-events-none"
            style={{ width: 320, height: 320, left: -90, bottom: -170, background: "var(--accent)", filter: "blur(80px)", opacity: 0.5 }}
          />
          <div
            aria-hidden="true"
            className="absolute rounded-full pointer-events-none"
            style={{ width: 220, height: 220, right: -50, top: -100, background: "var(--gold)", filter: "blur(70px)", opacity: 0.45 }}
          />
          <div className="relative flex flex-wrap items-start justify-between gap-5">
            <div>
              <div className="text-[12px] opacity-65">Net to you · {year}</div>
              <div className="text-[42px] font-medium tracking-[-0.04em] leading-none mt-2">
                {home.ytdNetUsd > 0 ? fmtUsd(home.ytdNetUsd) : fmtUsd(0)}
              </div>
              <div className="text-[12px] opacity-65 mt-2">Across your villas · paid monthly</div>
            </div>
            <dl className="flex gap-6 text-[12px] m-0">
              <div>
                <dt className="opacity-65">Next statement</dt>
                <dd className="text-[20px] font-medium m-0 mt-1">{home.nextStatementLabel}</dd>
              </div>
            </dl>
          </div>
          <div className="relative mt-auto pt-6">
            {hasChart ? (
              <>
                <div
                  role="img"
                  aria-label={`Net to you by month: ${monthly.map((m) => `${m.label} ${fmtUsd(m.netUsd)}`).join(", ")}`}
                  className="flex items-end gap-2"
                  style={{ height: 190 }}
                >
                  {monthly.map((m, i) => {
                    const last = i === monthly.length - 1;
                    return (
                      <div key={m.monthIso} className="flex-1 flex flex-col items-center justify-end h-full gap-1.5">
                        {last && m.netUsd > 0 ? (
                          <span className="text-[10.5px] font-medium rounded-full px-1.5 py-0.5 bg-white/15 whitespace-nowrap">
                            {fmtUsd(m.netUsd)}
                          </span>
                        ) : null}
                        <div
                          className="w-full rounded-[6px]"
                          style={{
                            height: Math.max(3, (Math.max(0, m.netUsd) / maxNet) * 158),
                            background: m.netUsd > 0
                              ? last
                                ? "linear-gradient(180deg, #B197FC, #748FFC)"
                                : "rgba(116,143,252,0.55)"
                              : "rgba(255,255,255,0.12)",
                          }}
                        />
                      </div>
                    );
                  })}
                </div>
                <div className="flex gap-2 text-[11px] opacity-50 mt-2">
                  {monthly.map((m) => (
                    <span key={m.monthIso} className="flex-1 text-center">{m.label}</span>
                  ))}
                </div>
              </>
            ) : (
              <div className="flex flex-col gap-3">
                <div aria-hidden="true" className="flex items-end gap-2" style={{ height: 120 }}>
                  {Array.from({ length: 12 }, (_, i) => (
                    <span
                      key={i}
                      className="flex-1 rounded-[6px]"
                      style={{ height: `${20 + ((i * 37) % 60)}%`, background: "rgba(255,255,255,0.07)", border: "1px dashed rgba(255,255,255,0.14)" }}
                    />
                  ))}
                </div>
                <p className="text-[13px] opacity-65 m-0">Monthly payouts appear here after your first statement.</p>
              </div>
            )}
          </div>
        </div>

        <div className="flex flex-col gap-3.5">
          {home.pendingStatement ? (
            <div className="card p-5" style={{ background: "var(--accent-weak)" }}>
              <div className="text-[12px] text-ink-tertiary">Waiting for your review</div>
              <div className="text-[22px] font-medium mt-1">{home.pendingStatement.periodLabel}</div>
              <div className="text-[12.5px] text-ink-secondary mt-1">
                {home.pendingStatement.statementCode} · {fmtUsd(home.pendingStatement.netUsd)} net
              </div>
              <Link href={home.pendingStatement.href} className="btn btn-primary btn-sm mt-4 inline-flex">
                Review statement →
              </Link>
            </div>
          ) : (
            <Link href="/owner/statements" className="card p-5 flex items-center justify-between gap-3 hover:opacity-90">
              <span>
                <span className="block text-[12px] text-ink-tertiary">Statements</span>
                <span className="block text-[18px] font-medium mt-1">All clear</span>
                <span className="block text-[12.5px] text-ink-secondary mt-0.5">Nothing awaiting your review</span>
              </span>
              <span className="text-[13px] text-accent">All →</span>
            </Link>
          )}

          <div className="card p-5 flex-1">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-[16px] font-medium m-0">Last 30 days</h2>
                <div className="text-[12px] text-ink-tertiary mt-0.5">Across your villas</div>
              </div>
              <Link href="/owner/revenue" className="text-[13px] text-accent hover:underline">
                Revenue →
              </Link>
            </div>
            <div className="flex items-center gap-5 mt-4">
              <Ring
                id="owner-occ"
                pct={stats?.occupancy30DayPct ?? 0}
                size={112}
                stroke={12}
                ariaLabel={`Occupancy ${Math.round(stats?.occupancy30DayPct ?? 0)}% over the last 30 days`}
              >
                <span className="text-[22px] font-medium leading-none">
                  {stats ? `${Math.round(stats.occupancy30DayPct)}%` : "—"}
                </span>
                <span className="text-[11px] text-ink-tertiary mt-1">occupied</span>
              </Ring>
              <dl className="flex-1 min-w-0 flex flex-col gap-3 m-0 text-[13px]">
                <div className="flex justify-between gap-2">
                  <dt className="text-ink-tertiary">Avg nightly rate</dt>
                  <dd className="m-0 font-medium">{stats && stats.adrUsd > 0 ? fmtUsd(stats.adrUsd) : "—"}</dd>
                </div>
                <div>
                  <div className="flex justify-between gap-2">
                    <dt className="text-ink-tertiary">Direct · OTA</dt>
                    <dd className="m-0 font-medium">
                      {stats && stats.directPct + stats.otaPct > 0
                        ? `${Math.round(stats.directPct)}% · ${Math.round(stats.otaPct)}%`
                        : "—"}
                    </dd>
                  </div>
                  {stats && stats.directPct + stats.otaPct > 0 ? (
                    <div
                      aria-hidden="true"
                      className="flex h-2 rounded-full overflow-hidden gap-[3px] mt-2"
                    >
                      <div style={{ flex: Math.max(stats.directPct, 0.5), background: "var(--accent)" }} />
                      <div style={{ flex: Math.max(stats.otaPct, 0.5), background: "var(--gold)" }} />
                    </div>
                  ) : null}
                </div>
              </dl>
            </div>
          </div>
        </div>
      </div>

      {/* Villas */}
      <section className="card p-5">
        <div className="flex items-start justify-between gap-3 mb-4">
          <div>
            <h2 className="text-[16px] font-medium m-0">{home.villas.length === 1 ? "Your villa" : "Your villas"}</h2>
            <div className="text-[12px] text-ink-tertiary mt-0.5">Occupancy and net to you this month</div>
          </div>
          <Link href="/owner/villas" className="text-[13px] text-accent hover:underline">
            All villas ({home.villas.length}) →
          </Link>
        </div>
        {home.villas.length === 0 ? (
          <p className="text-[13px] text-ink-tertiary m-0">
            No villa ownership recorded. Contact your operator to confirm shares.
          </p>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
            {home.villas.map((v) => {
              const occ = Math.max(0, Math.min(100, v.occupancyPct));
              return (
                <Link
                  key={v.id}
                  href={v.href}
                  className="rounded-[16px] border border-line-soft p-4 flex gap-4 items-center hover:border-line-strong transition-colors"
                >
                  <div
                    aria-hidden="true"
                    className="w-[72px] h-[72px] rounded-[14px] shrink-0 bg-cover bg-center flex items-center justify-center text-white text-[12.5px] font-medium px-1 text-center"
                    style={
                      v.imageUrl
                        ? { backgroundImage: `url(${v.imageUrl})` }
                        : { background: "linear-gradient(135deg, var(--accent), var(--gold))" }
                    }
                  >
                    {v.imageUrl ? null : v.code !== "—" ? v.code.slice(0, 6) : "V"}
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="text-[15px] font-medium truncate">{v.name}</span>
                      <span className="text-[14px] font-medium whitespace-nowrap">
                        {v.netUsd > 0 ? fmtUsd(v.netUsd) : "—"}
                      </span>
                    </div>
                    <div className="text-[12px] text-ink-tertiary mt-0.5 truncate">
                      {[v.code !== "—" ? v.code : null, v.location, v.bedrooms ? `${v.bedrooms} BR` : null]
                        .filter(Boolean)
                        .join(" · ")}
                    </div>
                    <div className="flex items-center gap-2.5 mt-2.5">
                      <div className="flex-1 h-2 rounded-full bg-inset overflow-hidden">
                        <div
                          className="h-full rounded-full"
                          style={{ width: `${occ}%`, background: "linear-gradient(90deg, var(--accent), var(--gold))" }}
                        />
                      </div>
                      <span className="text-[11.5px] text-ink-tertiary whitespace-nowrap">{occ}% occupied</span>
                    </div>
                  </div>
                </Link>
              );
            })}
          </div>
        )}
      </section>

      {/* Upcoming · activity */}
      <div className="grid grid-cols-1 gap-3.5 lg:grid-cols-[1.3fr_1fr]">
        <section className="card p-5">
          <div className="flex items-start justify-between gap-3 mb-3">
            <div>
              <h2 className="text-[16px] font-medium m-0">Next 14 days</h2>
              <div className="text-[12px] text-ink-tertiary mt-0.5">Guest arrivals and your stays</div>
            </div>
            <Link href="/owner/calendar" className="text-[13px] text-accent hover:underline">
              Calendar →
            </Link>
          </div>
          <UpcomingList
            items={home.upcoming.map((u) => ({ ...u, dateLabel: fmtDay(u.dateLabel) }))}
            emptyMessage="No arrivals or stays in the next 14 days."
          />
        </section>

        <section className="card p-5">
          <h2 className="text-[16px] font-medium m-0">Recent updates</h2>
          <div className="text-[12px] text-ink-tertiary mt-0.5 mb-3">From your operator</div>
          {home.recentActivity.length === 0 ? (
            <p className="text-[13px] text-ink-tertiary m-0">No updates yet.</p>
          ) : (
            <ul className="m-0 p-0 list-none flex flex-col">
              {home.recentActivity.slice(0, 6).map((a) => (
                <li key={a.id} className="flex gap-3 py-2.5 border-b border-line-soft last:border-b-0">
                  <span aria-hidden="true" className="w-2 h-2 rounded-full mt-1.5 shrink-0" style={{ background: "var(--accent)" }} />
                  <span className="min-w-0">
                    <span className="block text-[13px] leading-snug">{a.what}</span>
                    <span className="block text-[11.5px] text-ink-tertiary mt-0.5">{a.when}</span>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      <section className="card p-5">
        <h2 className="text-[16px] font-medium m-0 mb-4">Quick actions</h2>
        <OwnerQuickActions villas={villaOptions} />
      </section>
    </div>
  );
}
