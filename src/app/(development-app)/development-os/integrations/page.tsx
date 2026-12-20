import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft, ArrowUpRight } from "lucide-react";
import { EmptyState } from "@/components/ui/empty-state";
import { DevelopmentShell } from "@/components/development/development-shell";
import { getDb } from "@/lib/db/client";
export const metadata: Metadata = {
  title: "Integrations · Development OS",
};
export const dynamic = "force-dynamic";

/**
 * Stage 6.P1.G.3 — Platform-wide integrations health hub.
 * Stage 10.M.5 — fixed runtime 500 (Track B closure):
 *   - Dropped the dead `void CHANNEL_LABELS` import that pulled a
 *     "use client" module into this server-component graph.
 *   - Wrapped every db query in safeQuery so a query failure surfaces
 *     a degraded view (zeros) instead of a 500 page.
 *   - Switched StatTile → 10.D <DashboardKpi>.
 */
export default async function IntegrationsHubPage() {
  const db = getDb();
  if (!db) {
    return (
      <DevelopmentShell>
        <div className="page-header">
          <div className="left">
            <h1>Integrations</h1>
          </div>
        </div>
        <EmptyState
          title="Database not configured"
          description="Set DATABASE_URL."
        />
      </DevelopmentShell>
    );
  }

  return (
    <DevelopmentShell>
      <div className="page-header">
        <div className="left">
          <div className="crumb">
            <Link href="/development-os">Development OS</Link> /{" "}
            <span>Integrations</span>
          </div>
          <h1>Integrations</h1>
          <p className="text-[13px] text-ink-3 mt-2 max-w-[680px]">
            Health hub for every external system the platform talks to. Click a
            category to drill into per-connection detail.
          </p>
        </div>
        <div className="actions">
          <Link href="/development-os" className="btn btn-secondary">
            <ArrowLeft className="w-4 h-4" strokeWidth={1.75} />
            Command center
          </Link>
        </div>
      </div>

      <div>
        <div className="label mb-2.5">Integration categories</div>
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
          <CategoryCard
            title="Communications"
            href="/development-os/whatsapp"
            description="WhatsApp Business, message templates, and the per-org messaging runtime."
          />
          <CategoryCard
            title="Banking + Payments"
            href="/development-os/banking"
            description="Bank connections, statement imports, and reconciliation."
          />
          <CategoryCard
            title="Marketing + Analytics"
            href="/development-os/marketing"
            description="Ad platforms, attribution, and campaign + transactional email."
          />
          <CategoryCard
            title="Productivity"
            href="/development-os/productivity"
            description="Google Workspace: Calendar, Gmail, Sheets, and Drive."
          />
          <CategoryCard
            title="AI Agents"
            href="/development-os/ai-agents"
            description="Provider catalog, per-agent routing, and the automation fleet."
          />
        </div>
      </div>
    </DevelopmentShell>
  );
}

function CategoryCard({
  title,
  href,
  description,
}: {
  title: string;
  href: string;
  description: string;
}) {
  return (
    <Link
      href={href}
      className="group block rounded-md border border-line-soft p-3 transition-colors hover:border-line-strong hover:bg-muted"
    >
      <div className="flex items-center justify-between">
        <span className="text-sm font-medium text-ink">{title}</span>
        <ArrowUpRight
          className="w-4 h-4 text-ink-tertiary group-hover:text-accent"
          strokeWidth={1.75}
        />
      </div>
      <p className="text-[11px] text-ink-tertiary mt-1 leading-relaxed">
        {description}
      </p>
    </Link>
  );
}
