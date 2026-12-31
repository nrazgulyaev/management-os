import Link from "next/link";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { DbStatusNotice } from "@/components/admin/db-status";
import { FigureStrip, WorkCard, WorkEmpty, WorkHead, WorkLinks } from "@/components/dashboard/work-page";
import { ExpenseAddButton } from "@/components/finance/expense-add-button";
import { CreatePoolButton, EditPoolButton, PoolVillasButton } from "@/components/finance/pool-forms";
import { getCurrentUserContext, hasPermission } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { expenseTypeName } from "@/features/expenses/expense-types";
import { addMonths, monthName, readMonth } from "@/features/finance/month-pure";
import { getStatementSettings } from "@/features/finance/statement-settings";
import { getVillaHeroUrls } from "@/features/owner-portal/get-owner-insights";
import { suggestPools } from "@/features/villa-pools/pure";
import { listVillaPools, poolMonths, poolableVillas, type PoolMonth } from "@/features/villa-pools/queries";
import { formatMoneyMinor } from "@/lib/money";
import { baliDate, stayDay } from "@/lib/stay-dates";

export const metadata = { title: "Rental pools" };
export const dynamic = "force-dynamic";

const PATH = "/dashboard/finance/pools";
const short = (minor: bigint) => formatMoneyMinor(minor, "IDR", { compact: true });
const plain = (minor: bigint) => short(minor).replace(/IDR\s/, "");
const villasWord = (n: number) => `${n} ${n === 1 ? "villa" : "villas"}`;

/** Bars: what guests of each villa paid. The line across them: the equal part every villa gets. */
function Levels({ p, month }: { p: PoolMonth; month: string }) {
  const top = p.villas.reduce((m, v) => (v.earnedMinor > m ? v.earnedMinor : m), 1n);
  const parts = p.villas.map((v) => v.partMinor);
  const spread = parts.reduce((m, x) => (x > m ? x : m), 0n) - parts.reduce((m, x) => (x < m ? x : m), parts[0] ?? 0n);
  // Rounding leaves a difference of a few cents; a villa that joined later has a real one.
  const equal = spread < 10_000n;
  const at = (minor: bigint) => `${Number((minor * 1000n) / top) / 10}%`;
  return (
    <figure className="pool-levels" data-equal={equal || undefined}>
      <ul style={equal ? ({ "--part": at(parts[0] ?? 0n) } as React.CSSProperties) : undefined}>
        {p.villas.map((v) => (
          <li key={v.id}>
            <span className="who">
              <b>{v.code}</b>
              <small>{v.ownerNights > 0 ? `owner here ${v.ownerNights} ${v.ownerNights === 1 ? "night" : "nights"}` : v.leaving ? "owner asked to take it out" : v.from > `${month}-01` ? `from ${stayDay(v.from)}` : v.to ? `until ${stayDay(v.to)}` : v.ownerNames.join(", ") || "no owner yet"}</small>
            </span>
            <span className="bar" aria-hidden>
              <i style={{ width: at(v.earnedMinor) }} />
            </span>
            <span className="won">
              {v.bookings === 0 ? "no guests" : short(v.earnedMinor)}
              <small>{v.bookings === 0 ? "" : `${v.bookings} ${v.bookings === 1 ? "booking" : "bookings"}`}</small>
            </span>
            <span className="gets">{short(v.partMinor)}</span>
          </li>
        ))}
      </ul>
      <figcaption>
        <span className="k-own">What its guests paid</span>
        {equal && <span className="k-part">Equal part, {short(parts[0] ?? 0n)}</span>}
        <span className="k-gets">Its part of the income</span>
      </figcaption>
    </figure>
  );
}

function Cleanings({ p }: { p: PoolMonth }) {
  const extra = Math.max(0, p.cleanings - p.norm);
  const cost = p.extraCleaningMinor === null ? null : p.extraCleaningMinor * BigInt(extra);
  return (
    <div className="pool-clean" data-over={extra > 0 || undefined}>
      <h4>Cleanings</h4>
      <p className="n">
        {p.cleanings} <small>done, {p.norm} paid for in the Service Charge</small>
      </p>
      <span className="bar" aria-hidden>
        <i style={{ width: `${Math.min(100, (Math.min(p.cleanings, p.norm) / Math.max(p.cleanings, p.norm, 1)) * 100)}%` }} />
      </span>
      <p className="s">
        {extra === 0
          ? `${p.cleaningsPerWeek} a week for each villa. Nothing extra to pay.`
          : cost === null
            ? `${extra} above the norm. Set a price in Edit, or add the bill as a pool cost.`
            : `${extra} above the norm, ${short(cost)} split between the pool when statements are made.`}
      </p>
      {p.inStays.map((v) => (
        <p key={v.code} className="s">
          {`${v.done} more in ${v.code} during the owner's stay. ${v.extra === 0 ? "Within its included ones" : `${v.extra} above its norm`}, not charged to the pool.`}
        </p>
      ))}
    </div>
  );
}

export default async function PoolsPage({ searchParams }: { searchParams: Promise<{ month?: string }> }) {
  const sp = await searchParams;
  const today = baliDate();
  const month = readMonth(sp.month, today.slice(0, 7));
  const organizationId = await requireOrgId();
  const [pools, villas, ctx, settings] = await Promise.all([poolMonths(organizationId, month), poolableVillas(organizationId), getCurrentUserContext(), getStatementSettings()]);
  const inPools = await listVillaPools(organizationId, villas.map((v) => v.id), today);
  const canEdit = hasPermission(ctx, "finance.write");
  const photos = await getVillaHeroUrls(villas.map((v) => v.id)).catch((): Record<string, string> => ({}));
  const poolOf = (villaId: string) => inPools.find((m) => m.villaId === villaId);
  const free = villas.filter((v) => !poolOf(v.id));
  const ideas = suggestPools(free);
  const busy = (except?: string) => Object.fromEntries(inPools.filter((m) => m.poolId !== except).map((m) => [m.villaId, m.poolName]));

  const live = pools.filter((p) => p.villas.length > 0 || p.costs.length > 0);
  const idle = pools.filter((p) => !live.includes(p));
  const sum = (f: (p: PoolMonth) => bigint) => live.reduce((s, p) => s + f(p), 0n);
  const extra = live.reduce((s, p) => s + Math.max(0, p.cleanings - p.norm), 0);
  const income = sum((p) => p.incomeMinor);
  const create = canEdit && villas.length > 1 && <CreatePoolButton label="New pool" villas={villas} busy={busy()} today={today} />;
  const ideaRows = ideas.length > 0 && (
    <ul className="pool-ideas">
      {ideas.map((i) => (
        <li key={i.key}>
          <span className="shots" aria-hidden>
            {i.villas.slice(0, 3).map((v) => (
              <i key={v.id} style={photos[v.id] ? { backgroundImage: `url(${JSON.stringify(photos[v.id])})` } : undefined} />
            ))}
          </span>
          <span className="who">
            <b>{i.name}</b>
            <small>
              {i.projectName}: {i.villas.map((v) => v.code).join(", ")}
            </small>
          </span>
          {canEdit && <CreatePoolButton label="Create this pool" className="btn btn-secondary" villas={villas} busy={busy()} today={today} start={{ name: i.name, projectId: i.projectId, villaIds: i.villas.map((v) => v.id) }} />}
        </li>
      ))}
    </ul>
  );

  return (
    <div className="work">
      <WorkHead
        crumb={{ href: "/dashboard/finance", label: "Finance" }}
        title="Rental pools"
        lead="Villas of one kind that share income and guest costs equally, whichever of them was booked. A repair stays with the owner of that villa. While an owner lives in a villa, it is out of the pool."
        actions={pools.length > 0 && create}
      />
      <DbStatusNotice />
      {pools.length === 0 ? (
        <>
          <WorkEmpty photo="villa-pool" title="No pools yet" actions={ideas.length === 0 && create}>
            {ideas.length > 0
              ? "Villas of the same size in one complex usually make one pool. Start with one of these, or put your own together."
              : villas.length > 1
                ? "Choose the villas that will share. From that day every booking of the pool is divided equally between them in the owner statements."
                : "A pool needs at least two villas in one complex. Add the villas first."}
          </WorkEmpty>
          {ideas.length > 0 && (
            <WorkCard title="Pools you could start with" aside={create}>
              {ideaRows}
            </WorkCard>
          )}
        </>
      ) : (
        <>
          <div className="work-tools">
            <nav className="work-step fin-step" aria-label="Month">
              <Link href={`${PATH}?month=${addMonths(month, -1)}`} aria-label="Previous month">
                <ChevronLeft width={18} height={18} aria-hidden />
              </Link>
              <Link href={PATH} title="Go to this month">
                {monthName(month)}
              </Link>
              <Link href={`${PATH}?month=${addMonths(month, 1)}`} aria-label="Next month">
                <ChevronRight width={18} height={18} aria-hidden />
              </Link>
            </nav>
          </div>
          {settings.revenueSource !== "bookings" && (
            <section className="fin-notice">
              <p>
                Pools divide income that is counted from bookings. Your statements read recorded income instead, so nothing is shared yet. Choose Bookings in <Link href="/dashboard/finance/statement-settings">Statement settings</Link>.
              </p>
            </section>
          )}
          <FigureStrip
            lead={{ label: `Pool income in ${monthName(month)}`, value: plain(income), sub: "IDR, before fees, tax and costs" }}
            rest={[
              { label: "Platform fees", value: plain(sum((p) => p.platformMinor)), sub: "shared equally too" },
              { label: "Pool costs", value: plain(sum((p) => p.costsMinor)), sub: "above the Service Charge" },
              { label: "Extra cleanings", value: extra, sub: "above the norm", tone: extra ? "danger" : undefined },
              { label: "Villas in pools", value: inPools.length, sub: free.length ? `${free.length} on their own` : "all of them" },
            ]}
          />
          <ul className="pools">
            {live.map((p) => {
              const photo = p.villas.map((v) => photos[v.id]).find(Boolean);
              return (
                <li key={p.id} className="work-card">
                  <header>
                    <span className="shot" style={photo ? { backgroundImage: `url(${JSON.stringify(photo)})` } : undefined} aria-hidden />
                    <div className="who">
                      <h2>{p.name}</h2>
                      <p>
                        {p.projectName}, {villasWord(p.villas.length)}
                      </p>
                    </div>
                    <p className="sum">
                      {short(p.incomeMinor)}
                      <small>earned together</small>
                    </p>
                    {canEdit && (
                      <div className="acts">
                        <EditPoolButton poolId={p.id} normInCharge={p.normInCharge} terms={{ name: p.name, cleaningsPerWeek: String(p.cleaningsPerWeek), extraCleaning: p.extraCleaningMinor === null ? "" : (p.extraCleaningMinor / 100n).toString() }} />
                        <PoolVillasButton poolId={p.id} name={p.name} villas={villas.filter((v) => v.projectId === p.projectId)} busy={busy(p.id)} current={inPools.filter((m) => m.poolId === p.id).map((m) => m.villaId)} today={today} />
                      </div>
                    )}
                  </header>
                  <div className="pool-body">
                    <Levels p={p} month={month} />
                    <div className="pool-side">
                      <Cleanings p={p} />
                      <div className="pool-costs">
                        <h4>
                          Pool costs <b>{short(p.costsMinor)}</b>
                        </h4>
                        {p.costs.length === 0 ? (
                          <p className="s">Shampoo, laundry and other things for guests that the Service Charge does not cover go here.</p>
                        ) : (
                          <ul>
                            {p.costs.slice(0, 4).map((c) => (
                              <li key={c.id}>
                                <span>
                                  {c.description}
                                  <small>
                                    {expenseTypeName(c.type)}, {stayDay(c.day)}
                                  </small>
                                </span>
                                <b>{formatMoneyMinor(c.amountMinor, c.currency, { compact: true })}</b>
                              </li>
                            ))}
                          </ul>
                        )}
                        <div className="acts">
                          {canEdit && <ExpenseAddButton today={today} poolId={p.id} villas={[]} projects={[]} pools={[{ id: p.id, label: p.name }]} />}
                          {p.costs.length > 4 && <Link href={`/dashboard/finance/expenses?month=${month}#list`}>and {p.costs.length - 4} more</Link>}
                        </div>
                      </div>
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
          {live.length === 0 && <p className="empty-note">No villa was in a pool in {monthName(month)}.</p>}
          {idle.length > 0 && (
            <WorkCard title={`Without villas in ${monthName(month)}`}>
              <ul className="pool-ideas">
                {idle.map((p) => (
                  <li key={p.id}>
                    <span className="who">
                      <b>{p.name}</b>
                      <small>{p.projectName}</small>
                    </span>
                    {canEdit && <PoolVillasButton poolId={p.id} name={p.name} villas={villas.filter((v) => v.projectId === p.projectId)} busy={busy(p.id)} current={inPools.filter((m) => m.poolId === p.id).map((m) => m.villaId)} today={today} />}
                  </li>
                ))}
              </ul>
            </WorkCard>
          )}
          {ideas.length > 0 && <WorkCard title="Villas that could be pools too">{ideaRows}</WorkCard>}
        </>
      )}
      <WorkLinks
        label="More about shares"
        links={[
          { href: "/dashboard/finance/split", label: "Owners and us" },
          { href: "/dashboard/finance/statements", label: "Owner statements" },
          { href: "/dashboard/finance/statement-settings", label: "Tax and our percentage" },
        ]}
      />
    </div>
  );
}
