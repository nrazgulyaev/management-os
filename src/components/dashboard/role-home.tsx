import { humanize } from "@/lib/display";
import "server-only";
import { Suspense } from "react";
import Link from "next/link";
import { Card, HandoffBadge } from "@/components/dashboard/primitives";
import { DeskBoard, DeskSkeleton } from "@/components/front-office/desk";
import { GlassStat, PortalHeading } from "@/components/layout/portal-page-header";
import { hasPermission, type CurrentUserContext } from "@/features/auth/permissions";
import { loadDesk, type Desk, type DeskAccess } from "@/features/front-office/desk";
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

const FIGURES: Record<DeskSectionId, { label: string; of: (d: Desk) => { n: number; failed: boolean } }> = {
  arrivals: { label: "Arrivals", of: (d) => ({ n: d.arrivals.rows.length, failed: d.arrivals.failed }) },
  departures: { label: "Departures", of: (d) => ({ n: d.departures.rows.length, failed: d.departures.failed }) },
  cleaning: { label: "To clean", of: (d) => ({ n: d.cleaning.rows.length + d.cleaning.underArrivals, failed: d.cleaning.failed }) },
  guests: { label: "Waiting for an answer", of: (d) => ({ n: d.guests.rows.length, failed: d.guests.failed }) },
  channels: { label: "Channel problems", of: (d) => ({ n: d.channels.rows.length, failed: d.channels.failed }) },
  conflicts: { label: "Double bookings", of: (d) => ({ n: d.conflicts.platform.length + d.conflicts.calendar.length, failed: d.conflicts.failed }) },
  payments: { label: "Payments", of: (d) => ({ n: d.payments.rows.length, failed: d.payments.failed }) },
  unpaid: { label: "Unpaid", of: (d) => ({ n: d.unpaid.rows.length, failed: d.unpaid.failed }) },
};

async function DeskFigures({ desk, ids }: { desk: Promise<Desk>; ids: DeskSectionId[] }) {
  const data = await desk.catch(() => null);
  return ids.map((id) => {
    const f = data && FIGURES[id].of(data);
    return (
      <a key={id} href={`#desk-${id}`}>
        <GlassStat label={FIGURES[id].label} value={!f || f.failed ? "?" : f.n} />
      </a>
    );
  });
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
    <>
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
        <Suspense fallback={null}>
          {desk && <DeskFigures desk={desk} ids={visible.slice(0, 4)} />}
          {stock && <StockFigures stock={stock} />}
        </Suspense>
      </PortalHeading>
      <div className="mt-5">
        {desk && (
          <Suspense fallback={<DeskSkeleton />}>
            <DeskSection desk={desk} access={narrow} only={visible} />
          </Suspense>
        )}
        {stock && (
          <Suspense fallback={<p className="text-[14px] text-ink-tertiary">Loading stock…</p>}>
            <StockLists stock={stock} />
          </Suspense>
        )}
      </div>
      {children?.(desk ?? Promise.resolve())}
    </>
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
