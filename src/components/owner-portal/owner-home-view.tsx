/**
 * Owner-portal home (2026-12 redesign, "clean dashboards").
 * Presentational only: the page loads `getOwnerHome` (scoped to the
 * signed-in owner) and passes it in.
 */
import * as React from "react";
import Link from "next/link";
import { OwnerQuickActions } from "@/components/owner-portal/owner-quick-actions";
import type { OwnerHome } from "@/features/owner-portal/get-home";
import type { OwnerVillaOption } from "@/features/owner-portal/engagement-types";
import { usdCompactMajor as fmtUsd } from "@/features/owner-portal/owner-home-math";

const MONTH_NAMES: Record<string, string> = {
  Jan: "January", Feb: "February", Mar: "March", Apr: "April", May: "May", Jun: "June",
  Jul: "July", Aug: "August", Sep: "September", Oct: "October", Nov: "November", Dec: "December",
};

const CARD: React.CSSProperties = {
  background: "var(--t-paper, #fff)",
  border: "1px solid var(--t-line, #E9DFCF)",
  borderRadius: 24,
  minWidth: 0,
};
const MUTED = "var(--t-ink-4, #706355)";
const SERIF = "tx-serif";
/** Booked money: striped, so it is not told apart by colour alone. */
const BOOKED_FILL = "repeating-linear-gradient(135deg, var(--t-second-weak, #E4F1E9) 0 5px, #A9C9B6 5px 8px)";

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
  const maxNet = Math.max(1, ...monthly.map((m) => Math.max(0, m.netUsd) + (m.bookedUsd ?? 0)));
  const hasBooked = monthly.some((m) => (m.bookedUsd ?? 0) > 0);
  const hasChart = hasBooked || monthly.some((m) => m.netUsd > 0);
  const barText = (m: (typeof monthly)[number]) =>
    [m.netUsd > 0 || !m.bookedUsd ? fmtUsd(m.netUsd) : null, m.bookedUsd ? `${fmtUsd(m.bookedUsd)} booked` : null].filter(Boolean).join(" and ");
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

  // ---- Hero figures: latest month with a real payout + delta vs the month before.
  let latestIdx = -1;
  for (let i = monthly.length - 1; i >= 0; i--) {
    if (monthly[i].netUsd > 0) { latestIdx = i; break; }
  }
  const latest = latestIdx >= 0 ? monthly[latestIdx] : null;
  const prev = latestIdx > 0 ? monthly[latestIdx - 1] : null;
  const deltaPct =
    latest && prev && prev.netUsd > 0
      ? Math.round(((latest.netUsd - prev.netUsd) / prev.netUsd) * 100)
      : null;
  const latestMonthName = latest ? (MONTH_NAMES[latest.label] ?? latest.label) : "";
  const prevMonthName = prev ? (MONTH_NAMES[prev.label] ?? prev.label) : "";

  const firstVilla = home.villas[0];
  const heroPhoto = firstVilla?.imageUrl || "/os/villa-pool.webp";
  const heroPlace =
    home.villas.length === 1
      ? [firstVilla.name, firstVilla.location].filter(Boolean).join(" · ")
      : home.villas.length > 1
        ? `${home.villas.length} villas in your portfolio`
        : "Your portfolio";

  const occPct = stats ? Math.max(0, Math.min(100, Math.round(stats.occupancy30DayPct))) : 0;
  const pending = home.pendingStatement ?? null;

  return (
    <div className="flex flex-col gap-4 min-w-0">
      {/* 1. Photo hero */}
      <section
        className="relative overflow-hidden flex flex-col justify-between gap-10 text-white"
        style={{
          borderRadius: 28,
          padding: "clamp(16px, 3vw, 28px)",
          minHeight: 340,
          backgroundImage: `linear-gradient(180deg, rgba(30,20,12,0.12) 0%, rgba(30,20,12,0.72) 100%), url(${heroPhoto})`,
          backgroundSize: "cover",
          backgroundPosition: "center",
        }}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="tx-glass" style={{ padding: "8px 14px", borderRadius: 999, fontSize: 13, fontWeight: 500 }}>
            Owner portal
          </span>
          <span style={{ fontSize: 13, opacity: 0.92 }}>{dateLine}</span>
        </div>
        <div className="min-w-0">
          <div style={{ fontSize: 13, opacity: 0.92 }}>
            Welcome back, {ownerName.split(/\s+/)[0]} · {heroPlace}
          </div>
          <h1
            className={SERIF}
            style={{
              margin: "6px 0 14px",
              fontSize: "clamp(28px, 5vw, 46px)",
              lineHeight: 1.06,
              maxWidth: 760,
              overflowWrap: "anywhere",
              color: "#fff",
            }}
          >
            {latest
              ? `Your ${home.villas.length > 1 ? "villas" : "villa"} earned ${fmtUsd(latest.netUsd)} in ${latestMonthName}`
              : `${fmtUsd(0)} paid out so far`}
          </h1>
          <div className="flex flex-wrap gap-2">
            {deltaPct !== null ? (
              <span className="tx-glass" style={{ padding: "6px 12px", borderRadius: 999, fontSize: 12, fontWeight: 600 }}>
                {deltaPct > 0 ? "+" : ""}{deltaPct}% vs {prevMonthName}
              </span>
            ) : null}
            {home.ytdNetUsd > 0 ? (
              <span className="tx-glass" style={{ padding: "6px 12px", borderRadius: 999, fontSize: 12, fontWeight: 600 }}>
                {fmtUsd(home.ytdNetUsd)} net in {year}
              </span>
            ) : null}
            <span className="tx-glass" style={{ padding: "6px 12px", borderRadius: 999, fontSize: 12, fontWeight: 600 }}>
              Next statement {home.nextStatementLabel}
            </span>
          </div>
          {!latest ? (
            <p style={{ margin: "12px 0 0", fontSize: 13.5, maxWidth: 520 }}>
              Your first statement will appear here once your operator generates it.
            </p>
          ) : null}
        </div>
      </section>

      <p className="sr-only">{narrative}</p>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)] items-start">
        {/* Left column */}
        <div className="flex flex-col gap-4 min-w-0">
          {/* 3. Upcoming stays */}
          <section style={{ ...CARD, padding: 20 }}>
            <div className="flex flex-wrap items-start justify-between gap-3 mb-3">
              <div className="min-w-0">
                <h2 className={SERIF} style={{ margin: 0, fontSize: 22 }}>Upcoming stays</h2>
                <div style={{ fontSize: 12.5, color: MUTED, marginTop: 2 }}>Next 14 days · guest arrivals and your own stays</div>
              </div>
              <Link href="/owner/calendar" className="inline-flex items-center min-h-[44px] text-[13px] hover:underline" style={{ color: "var(--t-accent)" }}>
                Calendar
              </Link>
            </div>
            {home.upcoming.length === 0 ? (
              <p style={{ margin: 0, fontSize: 13.5, color: MUTED }}>No arrivals or stays in the next 14 days.</p>
            ) : (
              <ul className="m-0 p-0 list-none flex flex-col">
                {home.upcoming.map((u) => {
                  const [dd, mm] = fmtDay(u.dateLabel).split(" ");
                  return (
                    <li key={u.id} style={{ borderTop: "1px solid var(--t-line-soft, #F0E8DB)" }}>
                      <Link href={u.href} className="flex items-center gap-3 py-3 min-h-[44px]" style={{ color: "var(--t-ink)" }}>
                        <span
                          aria-hidden="true"
                          className="shrink-0 flex flex-col items-center justify-center"
                          style={{ width: 52, height: 56, borderRadius: 14, background: "var(--t-accent-weak, #F8E6DD)", color: "var(--t-accent-deep, #963C25)" }}
                        >
                          <span className={SERIF} style={{ fontSize: 20, lineHeight: 1 }}>{dd}</span>
                          <span style={{ fontSize: 10.5, fontWeight: 600, letterSpacing: "0.04em" }}>{mm}</span>
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate" style={{ fontSize: 14.5, fontWeight: 500 }}>{u.guest}</span>
                          <span className="block truncate" style={{ fontSize: 12.5, color: MUTED }}>
                            {u.nights} night{u.nights === 1 ? "" : "s"} · {u.villaCode}
                          </span>
                        </span>
                        {u.state ? (
                          <span className="shrink-0" style={{ fontSize: 11.5, fontWeight: 600, padding: "4px 10px", borderRadius: 999, background: "var(--t-second-weak, #E4F1E9)", color: "var(--t-second, #16402F)" }}>
                            {u.state === "checked_in" ? "In stay" : u.state === "confirmed" ? "Arriving" : u.state === "approved" ? "Your stay" : u.state === "requested" ? "Requested" : "Pre-arrival"}
                          </span>
                        ) : null}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          {/* Monthly net chart */}
          <section style={{ ...CARD, padding: 20 }}>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <h2 className={SERIF} style={{ margin: 0, fontSize: 22 }}>Net to you by month</h2>
                <div style={{ fontSize: 12.5, color: MUTED, marginTop: 2 }}>{hasBooked ? "Last 12 months of statements, and what is already booked" : "Last 12 months of statements"}</div>
              </div>
              <Link href="/owner/revenue" className="inline-flex items-center min-h-[44px] text-[13px] hover:underline" style={{ color: "var(--t-accent)" }}>
                Revenue
              </Link>
            </div>
            {hasChart ? (
              <>
                <div
                  role="img"
                  aria-label={`Net to you by month: ${monthly.map((m) => `${m.label} ${barText(m)}`).join(", ")}`}
                  className="flex items-end gap-1.5 mt-4"
                  style={{ height: 150 }}
                >
                  {monthly.map((m, i) => {
                    const last = i === latestIdx;
                    const booked = m.bookedUsd ?? 0;
                    return (
                      <div key={m.monthIso} title={`${m.label}: ${barText(m)}`} className="flex-1 min-w-0 flex flex-col items-center justify-end gap-0.5 h-full">
                        {booked > 0 && (
                          <div className="w-full" style={{ height: Math.max(4, (booked / maxNet) * 138), borderRadius: 8, background: BOOKED_FILL }} />
                        )}
                        {(m.netUsd > 0 || booked === 0) && (
                          <div
                            className="w-full"
                            style={{
                              height: Math.max(4, (Math.max(0, m.netUsd) / maxNet) * 140),
                              borderRadius: 8,
                              background: m.netUsd > 0 ? (last ? "var(--t-accent-fill, #C4583C)" : "var(--t-accent-soft, #EBC3B5)") : "var(--t-line, #E9DFCF)",
                            }}
                          />
                        )}
                      </div>
                    );
                  })}
                </div>
                <div aria-hidden="true" className="flex gap-1.5 mt-2" style={{ fontSize: 10.5, color: MUTED }}>
                  {monthly.map((m) => (
                    <span key={m.monthIso} className="flex-1 min-w-0 text-center overflow-hidden">{m.label.slice(0, 1)}</span>
                  ))}
                </div>
                {hasBooked && (
                  <p className="flex items-start gap-2" style={{ margin: "12px 0 0", fontSize: 12.5, lineHeight: 1.45, color: MUTED }}>
                    <span aria-hidden="true" className="shrink-0" style={{ width: 14, height: 14, marginTop: 2, borderRadius: 4, background: BOOKED_FILL }} />
                    <span>
                      Booked, no statement yet: your share after the management fee, before booking-site fees, tax, reserve and costs. It changes when bookings change.
                    </span>
                  </p>
                )}
              </>
            ) : (
              <div className="mt-4">
                <div aria-hidden="true" className="flex items-end gap-1.5" style={{ height: 90 }}>
                  {Array.from({ length: 12 }, (_, i) => (
                    <span key={i} className="flex-1 min-w-0" style={{ height: `${25 + ((i * 37) % 55)}%`, borderRadius: 8, background: "var(--t-canvas)", border: "1px dashed var(--t-line-strong)" }} />
                  ))}
                </div>
                <p style={{ margin: "10px 0 0", fontSize: 13, color: MUTED }}>Monthly payouts appear here after your first statement.</p>
              </div>
            )}
          </section>

          {/* Villas */}
          <section style={{ ...CARD, padding: 20 }}>
            <div className="flex flex-wrap items-start justify-between gap-3 mb-4">
              <div className="min-w-0">
                <h2 className={SERIF} style={{ margin: 0, fontSize: 22 }}>{home.villas.length === 1 ? "Your villa" : "Your villas"}</h2>
                <div style={{ fontSize: 12.5, color: MUTED, marginTop: 2 }}>Occupancy and net to you this month</div>
              </div>
              <Link href="/owner/villas" className="inline-flex items-center min-h-[44px] text-[13px] hover:underline" style={{ color: "var(--t-accent)" }}>
                All villas ({home.villas.length})
              </Link>
            </div>
            {home.villas.length === 0 ? (
              <p style={{ margin: 0, fontSize: 13.5, color: MUTED }}>
                No villa ownership recorded. Contact your operator to confirm shares.
              </p>
            ) : (
              <div className="grid grid-cols-1 gap-3 xl:grid-cols-2">
                {home.villas.map((v) => {
                  const occ = Math.max(0, Math.min(100, v.occupancyPct));
                  return (
                    <Link
                      key={v.id}
                      href={v.href}
                      className="flex gap-3 items-center min-w-0"
                      style={{ border: "1px solid var(--t-line)", borderRadius: 18, padding: 12, color: "var(--t-ink)" }}
                    >
                      <div
                        aria-hidden="true"
                        className="w-[64px] h-[64px] shrink-0 bg-cover bg-center flex items-center justify-center text-white text-[12px] font-medium px-1 text-center"
                        style={{
                          borderRadius: 14,
                          ...(v.imageUrl
                            ? { backgroundImage: `url(${v.imageUrl})` }
                            : { backgroundImage: "linear-gradient(135deg, var(--t-second), var(--t-accent-fill))" }),
                        }}
                      >
                        {v.imageUrl ? null : v.code !== "—" ? v.code.slice(0, 6) : "V"}
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="flex items-baseline justify-between gap-2">
                          <span className="truncate" style={{ fontSize: 15, fontWeight: 500 }}>{v.name}</span>
                          <span className="whitespace-nowrap" style={{ fontSize: 14, fontWeight: 500 }}>{v.netUsd > 0 ? fmtUsd(v.netUsd) : "—"}</span>
                        </div>
                        <div className="truncate" style={{ fontSize: 12, color: MUTED, marginTop: 2 }}>
                          {[v.code !== "—" ? v.code : null, v.location, v.bedrooms ? `${v.bedrooms} BR` : null].filter(Boolean).join(" · ")}
                        </div>
                        <div className="flex items-center gap-2 mt-2">
                          <div className="flex-1 min-w-0 overflow-hidden" style={{ height: 8, borderRadius: 999, background: "var(--t-line-soft)" }}>
                            <div style={{ height: "100%", width: `${occ}%`, borderRadius: 999, background: "var(--t-accent-fill)" }} />
                          </div>
                          <span className="whitespace-nowrap" style={{ fontSize: 11.5, color: MUTED }}>{occ}%</span>
                        </div>
                      </div>
                    </Link>
                  );
                })}
              </div>
            )}
          </section>
        </div>

        {/* Right column */}
        <div className="flex flex-col gap-4 min-w-0">
          {/* 2. Occupancy ring */}
          <section style={{ ...CARD, padding: 20 }} className="flex flex-wrap gap-x-5 gap-y-3 items-center">
            <div
              role="img"
              aria-label={stats ? `Occupancy ${occPct} percent over the last 30 days` : "Occupancy not available yet"}
              className="shrink-0 grid place-items-center"
              style={{
                width: 96,
                height: 96,
                borderRadius: "50%",
                background: stats
                  ? `conic-gradient(var(--t-accent-fill, #C4583C) 0 ${occPct}%, var(--t-line, #E9DFCF) ${occPct}% 100%)`
                  : "var(--t-line, #E9DFCF)",
              }}
            >
              <div className={`${SERIF} grid place-items-center`} style={{ width: 74, height: 74, borderRadius: "50%", background: "#fff", fontSize: 24 }}>
                {stats ? `${occPct}%` : "—"}
              </div>
            </div>
            <div className="min-w-0 flex-1" style={{ flexBasis: 150 }}>
              <div style={{ fontSize: 13, color: MUTED }}>Last 30 days occupancy</div>
              <div className={SERIF} style={{ fontSize: 21, lineHeight: 1.2, marginTop: 4 }}>
                {stats ? `${occPct}% booked · last 30 days` : "No occupancy data yet"}
              </div>
              <div style={{ fontSize: 13, color: MUTED, marginTop: 4 }}>
                {stats && stats.adrUsd > 0 ? `ADR ${fmtUsd(stats.adrUsd)}` : "ADR —"}
                {stats && stats.directPct + stats.otaPct > 0
                  ? ` · Direct ${Math.round(stats.directPct)}% · OTA ${Math.round(stats.otaPct)}%`
                  : ""}
              </div>
            </div>
          </section>

          {/* 5. Latest statement */}
          <section style={{ ...CARD, padding: 20, background: pending ? "var(--t-accent-weak, #F8E6DD)" : "var(--t-paper)" }}>
            <div style={{ fontSize: 12.5, color: MUTED }}>{pending ? "Waiting for your review" : "Statements"}</div>
            <div className={SERIF} style={{ fontSize: 22, marginTop: 2 }}>
              {pending ? pending.periodLabel : "All clear"}
            </div>
            <div style={{ fontSize: 13, color: "var(--t-ink-3)", marginTop: 2 }}>
              {pending ? `${pending.statementCode} · ${fmtUsd(pending.netUsd)} net` : "Nothing awaiting your review"}
            </div>
            <div className="flex flex-wrap gap-2 mt-3">
              {pending ? (
                <>
                  <Link href={pending.href} className="btn btn-primary btn-sm inline-flex items-center justify-center min-h-[44px]">
                    Review statement
                  </Link>
                  <a href={`${pending.href}/pdf`} className="btn btn-sm inline-flex items-center justify-center min-h-[44px]" aria-label={`Download PDF of ${pending.periodLabel} statement`}>
                    Download PDF
                  </a>
                </>
              ) : (
                <Link href="/owner/statements" className="btn btn-sm inline-flex items-center justify-center min-h-[44px]">
                  All statements
                </Link>
              )}
            </div>
          </section>

          {/* 4. Jungle suggestion: existing actions */}
          <section className="tx-hero" style={{ borderRadius: 24, padding: 20, minWidth: 0 }}>
            <div style={{ fontSize: 12.5, opacity: 0.85 }}>Your villa, your calendar</div>
            <div className={SERIF} style={{ fontSize: 22, lineHeight: 1.2, marginTop: 4 }}>
              Plan a stay of your own, or talk to your manager
            </div>
            <div className="flex flex-wrap gap-2 mt-4">
              <Link href="/owner/stays/new" className="inline-flex items-center justify-center min-h-[44px] px-4" style={{ borderRadius: 999, background: "#fff", color: "var(--t-second, #16402F)", fontSize: 13.5, fontWeight: 600 }}>
                Book an owner stay
              </Link>
              <Link href="/owner/inbox" className="tx-glass inline-flex items-center justify-center min-h-[44px] px-4" style={{ borderRadius: 999, color: "#fff", fontSize: 13.5, fontWeight: 600 }}>
                Message operator
              </Link>
            </div>
          </section>

          {/* Recent updates */}
          <section style={{ ...CARD, padding: 20 }}>
            <h2 className={SERIF} style={{ margin: 0, fontSize: 22 }}>Recent updates</h2>
            <div style={{ fontSize: 12.5, color: MUTED, margin: "2px 0 8px" }}>From your operator</div>
            {home.recentActivity.length === 0 ? (
              <p style={{ margin: 0, fontSize: 13.5, color: MUTED }}>No updates yet.</p>
            ) : (
              <ul className="m-0 p-0 list-none flex flex-col">
                {home.recentActivity.slice(0, 6).map((a) => (
                  <li key={a.id} className="flex gap-3 py-2.5" style={{ borderTop: "1px solid var(--t-line-soft)" }}>
                    <span aria-hidden="true" className="w-2 h-2 rounded-full mt-1.5 shrink-0" style={{ background: "var(--t-accent-fill)" }} />
                    <span className="min-w-0">
                      <span className="block text-[13.5px] leading-snug" style={{ overflowWrap: "anywhere" }}>{a.what}</span>
                      <span className="block text-[12px] mt-0.5" style={{ color: MUTED }}>{a.when}</span>
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </div>

      <section style={{ ...CARD, padding: 20 }}>
        <h2 className={SERIF} style={{ margin: "0 0 14px", fontSize: 22 }}>Quick actions</h2>
        <OwnerQuickActions villas={villaOptions} />
      </section>
    </div>
  );
}
