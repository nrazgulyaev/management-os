import { humanize } from "@/lib/display";
import "server-only";
import { Suspense } from "react";
import Link from "next/link";
import { WaitingRequests } from "@/components/dashboard/waiting-requests";
import { DayCards, DayCardsSkeleton } from "@/components/front-office/day-cards";
import { WeekBoard } from "@/components/front-office/week-board";
import { DeskBoard, DeskSkeleton } from "@/components/front-office/desk";
import { GlassStat, PortalHeading } from "@/components/layout/portal-page-header";
import { hasPermission, type CurrentUserContext } from "@/features/auth/permissions";
import { loadDesk, type Desk, type DeskAccess } from "@/features/front-office/desk";
import { loadWeek } from "@/features/front-office/week";
import { inboxAccess } from "@/features/inbox/inbox-access";
import { listLowStockItems } from "@/features/inventory/services";
import { listPurchaseRequests } from "@/features/procurement/services";
import type { DeskSectionId, RoleHome } from "@/features/workspace/role-home";
import { baliGreeting, baliToday } from "@/lib/greeting";
import { formatMoneyMinor } from "@/lib/money";
import { APP_TIME_ZONE } from "@/lib/timezone";

export async function deskAccess(ctx: CurrentUserContext): Promise<DeskAccess> {
  return {
    bookings: hasPermission(ctx, "bookings.read"),
    checkin: hasPermission(ctx, "bookings.write"),
    cleaning: hasPermission(ctx, "operations.read"),
    assign: hasPermission(ctx, "operations.assign"),
    complete: hasPermission(ctx, "operations.write"),
    money: hasPermission(ctx, "finance.read") || hasPermission(ctx, "bookings.write"),
    channels: hasPermission(ctx, "channels.read"),
    payments: hasPermission(ctx, "direct_booking.deposit.read"),
    inbox: (await inboxAccess()).read,
  };
}

/** Today's lists; `only` keeps the sections of one role. */
export async function DeskSection({ desk, access, only }: { desk: Promise<Desk>; access: DeskAccess; only?: DeskSectionId[] }) {
  const data = await desk.catch((e) => {
    console.error("[dashboard] desk failed", e);
    return null;
  });
  if (!data) {
    return (
      <p role="alert" className="mb-6 text-[14px] text-danger">
        Today&apos;s desk could not be loaded. Reload the page before you rely on it.
      </p>
    );
  }
  return <DeskBoard desk={data} access={access} only={only} />;
}

/** Today in figures, on the photo of the page heading. */
export function TodayFigures({ desk, ids }: { desk: Promise<Desk>; ids: DeskSectionId[] }) {
  return (
    <Suspense fallback={<DayCardsSkeleton n={ids.length} />}>
      <TodayCards desk={desk} ids={ids} />
    </Suspense>
  );
}

async function TodayCards({ desk, ids }: { desk: Promise<Desk>; ids: DeskSectionId[] }) {
  const data = await desk.catch(() => null);
  return data && <DayCards desk={data} ids={ids} />;
}

/** The days ahead load after today's lists: today comes first. */
export async function WeekSection({ after }: { after: Promise<unknown> }) {
  await after.catch(() => null);
  const week = await loadWeek().catch((e) => {
    console.error("[dashboard] week failed", e);
    return null;
  });
  return week ? <WeekBoard week={week} /> : <p role="alert" className="mb-6 text-[14px] text-danger">The next 7 days could not be loaded.</p>;
}

/** Today's lists, then the week. */
export function TodayBoard({ desk, access, only }: { desk: Promise<Desk>; access: DeskAccess; only?: DeskSectionId[] }) {
  return (
    <>
      <Suspense fallback={<DeskSkeleton />}>
        <DeskSection desk={desk} access={access} only={only} />
      </Suspense>
      {access.bookings && (
        <Suspense fallback={null}>
          <WeekSection after={desk} />
        </Suspense>
      )}
    </>
  );
}

/** The first screen of one staff role: greeting, today's figures, today's work. */
export function RoleHomePage({
  home,
  ctx,
  organizationId,
  access,
  children,
}: {
  home: RoleHome;
  ctx: CurrentUserContext;
  organizationId: string;
  access: DeskAccess;
  children?: (after: Promise<unknown>) => React.ReactNode;
}) {
  const has = (id: DeskSectionId) => home.sections.includes(id);
  // Read only what this role is shown.
  const narrow: DeskAccess = {
    ...access,
    channels: access.channels && (has("channels") || has("conflicts")),
    payments: access.payments && has("payments"),
    inbox: has("guests") ? access.inbox : [],
  };
  const visible = home.sections.filter((id) => id !== "guests" || access.inbox.some((k) => k !== "owner"));
  const desk = home.stock ? null : loadDesk(organizationId, narrow);
  const stock = home.stock ? loadStock(ctx) : null;
  const actions = home.actions.filter((a) => hasPermission(ctx, a.permission));
  const firstName = ctx.appUser?.fullName?.split(/\s+/)[0];

  return (
    <div className="role-home">
      <PortalHeading
        photo={home.photo}
        title={firstName ? `${baliGreeting()}, ${firstName}` : baliGreeting()}
        lead={`${baliToday()}. ${home.lead}`}
        actions={actions.map((a, i) => (
          <Link key={a.href} href={a.href} className={i === 0 ? "btn btn-primary" : "btn btn-secondary"}>
            {a.label}
          </Link>
        ))}
      >
        {desk && <TodayFigures desk={desk} ids={visible.slice(0, 4)} />}
        {stock && (
          <Suspense fallback={null}>
            <StockFigures stock={stock} />
          </Suspense>
        )}
      </PortalHeading>
      <Suspense fallback={null}>
        <WaitingRequests ctx={ctx} organizationId={organizationId} />
      </Suspense>
      <div className="mt-5">
        {desk && <TodayBoard desk={desk} access={narrow} only={visible} />}
        {stock && (
          <Suspense fallback={<p className="text-[14px] text-ink-tertiary">Loading stock…</p>}>
            <StockLists stock={stock} />
          </Suspense>
        )}
      </div>
      {children?.(desk ?? Promise.resolve())}
    </div>
  );
}

function loadStock(ctx: CurrentUserContext) {
  return Promise.all([
    hasPermission(ctx, "inventory.read") ? listLowStockItems().catch(() => null) : null,
    hasPermission(ctx, "procurement.read")
      ? listPurchaseRequests()
          .then((rows) => rows.filter((r) => ["draft", "submitted", "approved"].includes(r.status)))
          .catch(() => null)
      : null,
  ]);
}

async function StockFigures({ stock }: { stock: ReturnType<typeof loadStock> }) {
  const [low, requests] = await stock;
  const soon = requests?.filter((r) => r.requiredBy && r.requiredBy <= inDays(7)).length;
  return (
    <>
      <GlassStat label="Running out" value={low?.length ?? "?"} sub="below the minimum" />
      <GlassStat label="Open requests" value={requests?.length ?? "?"} sub={soon ? `${soon} needed within a week` : "none needed this week"} />
      <GlassStat label="Waiting for approval" value={requests?.filter((r) => r.status === "submitted").length ?? "?"} sub="sent, not approved yet" />
    </>
  );
}

const inDays = (n: number) => new Intl.DateTimeFormat("en-CA", { timeZone: APP_TIME_ZONE }).format(Date.now() + n * 86_400_000);
const count = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 1 });

function RequiredBy({ iso }: { iso: string | null }) {
  if (!iso) return <span className="desk-date" aria-hidden><b>?</b></span>;
  const [d, m] = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${iso.slice(0, 10)}T00:00:00Z`)).split(" ");
  return <span className="desk-date" data-tone={iso <= inDays(3) ? "danger" : undefined} aria-hidden><b>{d}</b>{m}</span>;
}

async function StockLists({ stock }: { stock: ReturnType<typeof loadStock> }) {
  const [low, requests] = await stock;
  // The emptiest shelf first.
  const items = low && [...low].sort((a, b) => a.totalStock / (a.reorderPoint || 1) - b.totalStock / (b.reorderPoint || 1));
  const byDate = requests && [...requests].sort((a, b) => (a.requiredBy ?? "9999").localeCompare(b.requiredBy ?? "9999"));
  const failed = <p role="alert" className="soft-none text-danger">This could not be loaded. Reload the page.</p>;
  return (
    <div className="bento">
      <section className="soft-card">
        <div className="soft-head">
          <div>
            <h2>Running <em>out</em></h2>
            <p>What is left, against the minimum</p>
          </div>
          <Link href="/dashboard/inventory/items">View all</Link>
        </div>
        {!items ? failed : items.length === 0 ? (
          <p className="soft-none">Every item is above its minimum.</p>
        ) : (
          <ul className="stock-grid">
            {items.slice(0, 6).map((i) => {
              const min = i.reorderPoint ?? 0;
              const pct = min > 0 ? Math.max(0, Math.min(100, (i.totalStock / min) * 100)) : 0;
              return (
                <li key={i.id}>
                  <Link href={`/dashboard/inventory/items/${i.id}`} data-tone={pct < 35 ? "danger" : undefined}>
                    <span className="nm"><b>{i.name}</b>{i.categoryName ?? i.sku}</span>
                    <span className="lv"><b>{count(i.totalStock)}</b> of {count(min)} {i.unit}</span>
                    <span className="bar" aria-hidden><i style={{ width: `${Math.max(pct, 2)}%` }} /></span>
                    <span className="od">{i.reorderQuantity ? `Usual order: ${count(i.reorderQuantity)} ${i.unit}` : "No usual order set"}</span>
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </section>
      <section className="desk-card desk-wide-list">
        <div className="desk-head">
          <h2>Open purchase requests</h2>
          {byDate && <span className="n">{byDate.length}</span>}
          <Link href="/dashboard/procurement/requests">View all</Link>
        </div>
        {!byDate ? <div className="px-[22px] pb-4">{failed}</div> : byDate.length === 0 ? (
          <p className="soft-none px-[22px] pb-4">No request is waiting.</p>
        ) : (
          <ul>
            {byDate.slice(0, 8).map((r) => (
              <li key={r.id} className="desk-row" data-link="">
                <RequiredBy iso={r.requiredBy} />
                <div className="desk-main">
                  <div className="desk-title"><Link href={`/dashboard/procurement/requests/${r.id}`}>{r.title}</Link></div>
                  <div className="desk-note">
                    <span className="desk-state" data-tone={r.status === "approved" ? "ok" : "warn"}>{humanize(r.status)}</span>
                    <span>{[r.requestedByName, r.projectName, r.requiredBy ? null : "no date set"].filter(Boolean).join(" · ")}</span>
                  </div>
                </div>
                {r.totalEstimatedMinor !== null && <span className="desk-sum">{formatMoneyMinor(r.totalEstimatedMinor, r.currency ?? "IDR")}</span>}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
