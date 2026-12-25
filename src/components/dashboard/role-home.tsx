import { humanize } from "@/lib/display";
import "server-only";
import { Suspense } from "react";
import Link from "next/link";
import { Card, HandoffBadge } from "@/components/dashboard/primitives";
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
  return (
    <>
      <GlassStat label="Running out" value={low?.length ?? "?"} />
      <GlassStat label="Open requests" value={requests?.length ?? "?"} />
    </>
  );
}

async function StockLists({ stock }: { stock: ReturnType<typeof loadStock> }) {
  const [low, requests] = await stock;
  const lists = [
    {
      title: "Running out",
      all: "/dashboard/inventory/items",
      empty: "Every item is above its minimum.",
      rows: low?.map((i) => ({ id: i.id, href: `/dashboard/inventory/items/${i.id}`, name: i.name, note: i.sku, state: null })),
    },
    {
      title: "Open purchase requests",
      all: "/dashboard/procurement/requests",
      empty: "No request is waiting.",
      rows: requests?.map((r) => ({
        id: r.id, href: `/dashboard/procurement/requests/${r.id}`, name: r.title,
        note: [r.requestedByName, r.requiredBy && `needed by ${r.requiredBy}`].filter(Boolean).join(" · "), state: r.status,
      })),
    },
  ];
  return (
    <div className="grid gap-4 items-start xl:grid-cols-2">
      {lists.map((l) => (
        <Card key={l.title} padding="none" overflowHidden className="desk-card">
          <div className="desk-head">
            <h2>{l.title}</h2>
            <Link href={l.all}>View all</Link>
          </div>
          {!l.rows ? (
            <p role="alert" className="desk-empty text-danger">This could not be loaded. Reload the page.</p>
          ) : l.rows.length === 0 ? (
            <p className="desk-empty">{l.empty}</p>
          ) : (
            <ul>
              {l.rows.slice(0, 8).map((r) => (
                <li key={r.id} className="desk-row">
                  <div>
                    <Link href={r.href} className="desk-title">{r.name}</Link>
                    {r.note && <div className="desk-note">{r.note}</div>}
                  </div>
                  {r.state && <HandoffBadge tone={r.state === "approved" ? "ok" : "warn"}>{humanize(r.state)}</HandoffBadge>}
                </li>
              ))}
            </ul>
          )}
        </Card>
      ))}
    </div>
  );
}
