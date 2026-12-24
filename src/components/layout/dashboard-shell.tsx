import * as React from "react";
import { BillingGraceBanner } from "@/components/layout/billing-grace-banner";
import { DemoReadOnlyBanner } from "@/components/layout/demo-read-only-banner";
import { CompanySwitcher } from "@/components/layout/company-switcher";
import { DashboardMobileNav, DashboardSectionTabs, DashboardSidebar } from "@/components/dashboard/sidebar";
import { DashboardTopbar } from "@/components/dashboard/topbar";
import { countUnreadForCurrentUser } from "@/features/notifications/services";
import { getCurrentUserContext, hasPermission } from "@/features/auth/permissions";
import { canUseAppSwitcher } from "@/features/auth/products-access";
import { getCurrentOrgTrial } from "@/features/billing/trial-services";
import { TrialBanner } from "@/components/billing/trial-banner";
import { PastDueBanner } from "@/components/billing/past-due-banner";
import { QuickAdd } from "@/components/dashboard/quick-add";
import { AppSwitcher } from "./app-switcher";
import { AppMain } from "@/components/layout/app-main";
import { humaniseRole } from "@/lib/role-display";

/** What the Add button offers, with the permission each form asks for. */
const QUICK_ADD = [
  { href: "/dashboard/bookings/new", label: "Booking", permission: "bookings.write" },
  { href: "/dashboard/operations/tasks/new", label: "Task", permission: "operations.write" },
  { href: "/dashboard/guests/new", label: "Guest", permission: "guests.write" },
  { href: "/dashboard/finance/expenses/new", label: "Expense", permission: "finance.write" },
  { href: "/dashboard/procurement/requests/new", label: "Purchase request", permission: "procurement.write" },
  { href: "/dashboard/villas/new", label: "Villa", permission: "villas.write" },
  { href: "/dashboard/owners/new", label: "Owner", permission: "owners.write" },
];

/**
 * Sprint _handoff/ Task 5 — Mgmt OS dashboard shell.
 *
 * Wires the new _handoff/-style Sidebar + Topbar
 * (`src/components/dashboard/*`) around every `(dashboard)/*` page.
 * All existing server data fetching is preserved:
 *
 *   - getCurrentUserContext()        → name/role/initials in topbar
 *   - countUnreadForCurrentUser()    → bell badge
 *   - getCurrentOrgTrial()           → TrialBanner above topbar
 *
 * Cross-product navigation lives in `AppSwitcher` (Mgmt ↔ Dev),
 * mounted in the topbar's `actions` slot. Product gating is enforced
 * upstream by `enforceProductAccess("mgmt")` in the layout.
 *
 * Below 900px the rail hides and `DashboardMobileNav` takes over.
 *
 * The wrapper element sets `data-product="management"` so the new
 * product-scoped CSS variables + classes (`.sidebar`, `.sb-item`,
 * `.topbar`, `.kpi`, …) resolve correctly even for apex traffic that
 * hits /dashboard/* directly without going through the middleware
 * x-product header.
 */
export async function DashboardShell({
  children,
}: {
  children: React.ReactNode;
}) {
  // PERF: the three independent reads run in parallel (one wall-clock round
  // trip instead of three serial ones). allSettled keeps each read's
  // individual fallback. They share the now-cache()'d auth lookup, so no
  // redundant Supabase round-trip either.
  const [unreadRes, trialRes, ctxRes] = await Promise.allSettled([
    countUnreadForCurrentUser(),
    getCurrentOrgTrial(),
    getCurrentUserContext(),
  ]);

  const unreadCount = unreadRes.status === "fulfilled" ? unreadRes.value : 0;
  const trial: Awaited<ReturnType<typeof getCurrentOrgTrial>> =
    trialRes.status === "fulfilled" ? trialRes.value : null;

  // Only the main admin of a dual-product (mgmt + dev) org gets the switcher.
  const canSwitch = await canUseAppSwitcher().catch(() => false);

  // Stage 10 — pull a display name + role for the topbar user chip.
  // Always safe; falls back to demo values when DB / auth isn't wired.
  let userName = "Operator";
  let userRole = "Manager";
  let userInitials = "AR";
  let quickAdd: { href: string; label: string }[] = [];
  if (ctxRes.status === "fulfilled") {
    const ctx = ctxRes.value;
    quickAdd = QUICK_ADD.filter((i) => hasPermission(ctx, i.permission)).map(({ href, label }) => ({ href, label }));
    if (ctx.appUser?.fullName) {
      userName = ctx.appUser.fullName;
      userInitials = computeInitials(ctx.appUser.fullName);
    }
    if (ctx.roles.length > 0) {
      userRole = humaniseRole(ctx.roles[0]);
    }
  }

  return (
    <div
      data-product="management"
      style={{ display: "flex", minHeight: "100vh", background: "var(--cream, var(--bg))" }}
    >
      <DashboardSidebar />
      <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column" }}>
        <DemoReadOnlyBanner />
        <PastDueBanner />
        <BillingGraceBanner />
        {trial && <TrialBanner state={trial.state} />}
        <DashboardTopbar
          unreadCount={unreadCount}
          userName={userName}
          userRole={userRole}
          userInitials={userInitials}
          actions={
            <>
              <QuickAdd items={quickAdd} />
              <CompanySwitcher />
              {canSwitch ? <AppSwitcher /> : null}
            </>
          }
        />
        <DashboardSectionTabs />
        <AppMain>{children}</AppMain>
      </div>
      <DashboardMobileNav />
    </div>
  );
}

function computeInitials(name: string): string {
  const parts = name.trim().split(/\s+/).slice(0, 2);
  return parts.map((p) => p[0]?.toUpperCase() ?? "").join("") || "AR";
}

