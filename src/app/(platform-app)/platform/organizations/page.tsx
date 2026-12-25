/**
 * Stage 10.6.E.2.1 — Customer organizations list.
 *
 * All customer orgs at a glance. Filter by status, search by name/code,
 * link into per-org detail. Reads from existing organizations +
 * orgSubscriptions + subscriptionPlans tables.
 */

import { humanize } from "@/lib/display";
import { isPlatformViewerContext } from "@/features/auth/require-super-admin";
import type { Metadata } from "next";
import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import { SectionHeading, Card, Kpi } from "@/components/dashboard/primitives";
import { Badge } from "@/components/ui/badge";
import {
  FilterPills,
  type FilterPillItem,
} from "@/components/ui/primitives";
import { Table, THead, TBody, TR, TH, TD } from "@/components/ui/table";
import {
  listSubscriptionOsOrgs,
  listAssignablePlans,
  type SubscriptionOsOrgRow,
  type AssignablePlanOption,
} from "@/lib/subscription-os/queries";
import { safeQuery } from "@/lib/development/safe-query";
import { NewOrganizationButton } from "@/components/subscription-os/new-organization-button";

export const metadata: Metadata = { title: "Organizations · Platform Admin OS" };
export const dynamic = "force-dynamic";

const STATUS_TONE: Record<
  string,
  "success" | "info" | "warning" | "danger" | "neutral"
> = {
  active: "success",
  trial: "info",
  grace: "warning",
  cancelled: "danger",
  archived: "neutral",
  purged: "neutral",
  "no-subscription": "neutral",
};

function fmtMoney(minor: bigint | null, currency: string | null): string {
  if (!minor) return "—";
  const n = Number(minor) / 100;
  return `${currency ?? "USD"} ${n.toLocaleString("en-US", { minimumFractionDigits: 0 })}`;
}

function fmtDate(d: Date | null): string {
  if (!d) return "—";
  return d.toISOString().slice(0, 10);
}

function daysUntil(d: Date | null): string {
  if (!d) return "—";
  const diff = Math.ceil((d.getTime() - Date.now()) / 86_400_000);
  if (diff < 0) return `${Math.abs(diff)}d ago`;
  if (diff === 0) return "today";
  return `in ${diff}d`;
}

export default async function OrganizationsListPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string; search?: string }>;
}) {
  const sp = await searchParams;
  // Support tier = view only; mutation UI hidden (actions also refuse server-side).
  const canMutate = (await isPlatformViewerContext()).tier === "admin";
  const status =
    sp.status === "trial" ||
    sp.status === "active" ||
    sp.status === "grace" ||
    sp.status === "cancelled" ||
    sp.status === "archived" ||
    sp.status === "purged"
      ? sp.status
      : "";

  const orgs = await safeQuery(
    "subscription-os.listOrgs",
    listSubscriptionOsOrgs({ status, search: sp.search }),
    [] as SubscriptionOsOrgRow[],
    4000,
  );

  const assignablePlans = await safeQuery(
    "subscription-os.assignablePlans",
    listAssignablePlans(),
    [] as AssignablePlanOption[],
    4000,
  );

  const counts = {
    all: orgs.length,
    trial: orgs.filter((o) => o.status === "trial").length,
    active: orgs.filter((o) => o.status === "active").length,
    grace: orgs.filter((o) => o.status === "grace").length,
    cancelled: orgs.filter((o) => o.status === "cancelled").length,
  };

  // Build filter URLs preserving search.
  const baseHref = "/platform/organizations";
  const buildHref = (s: string): string => {
    const params = new URLSearchParams();
    if (s) params.set("status", s);
    if (sp.search) params.set("search", sp.search);
    const qs = params.toString();
    return qs ? `${baseHref}?${qs}` : baseHref;
  };

  const pills: FilterPillItem[] = [
    { value: "", label: "All", href: buildHref(""), count: counts.all },
    { value: "active", label: "Active", href: buildHref("active"), count: counts.active },
    { value: "trial", label: "Trial", href: buildHref("trial"), count: counts.trial },
    { value: "grace", label: "Grace", href: buildHref("grace"), count: counts.grace },
    { value: "cancelled", label: "Cancelled", href: buildHref("cancelled"), count: counts.cancelled },
  ];

  return (
    <div className="max-w-[1400px] mx-auto px-6 md:px-8 py-10 flex flex-col gap-10">
      <div>
        <div className="crumb">
          <Link href="/platform">Platform Admin OS</Link> / <span>Organizations</span>
        </div>
        <SectionHeading
          eyebrow="Platform · all tenants"
          title="Customer organizations"
          subtitle="Every customer org with its current subscription state. Filter by status or search by name / code, then drill into the per-org console."
          actions={canMutate ? <NewOrganizationButton plans={assignablePlans} /> : undefined}
        />
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-4">
        <Kpi
          label="Total orgs"
          value={String(counts.all)}
          sub="All customers"
        />
        <Kpi
          tone="success"
          label="Active · paid"
          value={String(counts.active)}
          sub="Recurring MRR"
        />
        <Kpi
          label="Trial"
          value={String(counts.trial)}
          sub="Evaluating"
        />
        <Kpi
          tone={counts.grace > 0 ? "warn" : undefined}
          label="Grace"
          value={String(counts.grace)}
          sub="Payment retry"
        />
        <Kpi
          tone={counts.cancelled > 0 ? "danger" : undefined}
          label="Cancelled"
          value={String(counts.cancelled)}
          sub="Churned"
        />
      </div>

      <FilterPills items={pills} current={status} label="Status" />

      <Card padding="none" overflowHidden>
        <div className="pf-card-h">
          <h3>
            {status
              ? `${status[0].toUpperCase()}${status.slice(1)} organizations`
              : "All organizations"}{" "}
            · {orgs.length}
          </h3>
        </div>
        <Table>
          <THead>
            <TR>
              <TH>Org</TH>
              <TH>Plan</TH>
              <TH>Status</TH>
              <TH>MRR</TH>
              <TH>Trial / period ends</TH>
              <TH>Products</TH>
              <TH className="text-right">Open</TH>
            </TR>
          </THead>
          <TBody>
            {orgs.length === 0 ? (
              <TR>
                <TD colSpan={7} className="text-ink-tertiary text-center py-10">
                  No organizations match your filter.
                </TD>
              </TR>
            ) : (
              orgs.map((o) => (
                <TR key={o.id}>
                  <TD>
                    <Link
                      href={`/platform/${o.organizationCode}`}
                      className="flex flex-col gap-0.5 hover:text-accent transition-colors"
                    >
                      <span className="text-ink font-medium truncate">
                        {o.name}
                      </span>
                      <span className="text-xs text-ink-tertiary font-mono">
                        {o.organizationCode}
                      </span>
                    </Link>
                  </TD>
                  <TD className="text-ink-secondary">
                    {o.planDisplayName ?? (
                      <span className="text-ink-tertiary">—</span>
                    )}
                  </TD>
                  <TD>
                    <Badge tone={STATUS_TONE[o.status] ?? "neutral"}>
                      {humanize(o.status)}
                    </Badge>
                    {o.isInternalComp && (
                      <Badge tone="gold" className="ml-1.5">
                        comp
                      </Badge>
                    )}
                  </TD>
                  <TD className="font-mono tabular-nums text-sm">
                    {o.status === "active"
                      ? fmtMoney(o.monthlyPriceMinor, o.currency)
                      : "—"}
                  </TD>
                  <TD className="text-sm">
                    {o.status === "trial" ? (
                      <span>
                        {fmtDate(o.trialEndsAt)}{" "}
                        <span className="text-ink-tertiary">
                          ({daysUntil(o.trialEndsAt)})
                        </span>
                      </span>
                    ) : o.status === "active" ? (
                      <span>{fmtDate(o.currentPeriodEndsAt)}</span>
                    ) : o.status === "cancelled" ? (
                      <span className="text-ink-tertiary">
                        cancelled {fmtDate(o.cancelledAt)}
                      </span>
                    ) : (
                      "—"
                    )}
                  </TD>
                  <TD>
                    <div className="flex gap-1">
                      {o.productsEnabled.map((p) => (
                        <Badge key={p} tone="outline">
                          {p}
                        </Badge>
                      ))}
                    </div>
                  </TD>
                  <TD className="text-right">
                    <Link
                      href={`/platform/${o.organizationCode}`}
                      className="inline-flex items-center text-ink-tertiary hover:text-ink"
                    >
                      <ArrowUpRight className="w-4 h-4" strokeWidth={1.75} />
                    </Link>
                  </TD>
                </TR>
              ))
            )}
          </TBody>
        </Table>
      </Card>
    </div>
  );
}
