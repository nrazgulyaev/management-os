import Link from "next/link";
import { WorkHead } from "@/components/dashboard/work-page";
import { getCurrentUserContext, hasPermission } from "@/features/auth/permissions";
import { getVillaHeroUrls } from "@/features/owner-portal/get-owner-insights";
import { listVillas } from "@/features/villas/services";

export const HOME = "/dashboard/maintenance-intelligence";
const TABS = [
  ["", "Plans"],
  ["/risks", "Warnings"],
  ["/templates", "Kinds of service"],
] as const;

export function ServiceHead({ on, title, lead, actions }: { on: (typeof TABS)[number][0]; title: string; lead: string; actions?: React.ReactNode }) {
  return (
    <>
      <WorkHead crumb={{ href: "/dashboard/operations", label: "Operations" }} title={title} lead={lead} actions={actions} />
      <nav className="work-seg site-seg" aria-label="Villa service">
        {TABS.map(([path, label]) => (
          <Link key={path} href={`${HOME}${path}`} aria-current={path === on ? "page" : undefined}>
            {label}
          </Link>
        ))}
      </nav>
    </>
  );
}

export async function loadService() {
  const [villas, ctx] = await Promise.all([listVillas(), getCurrentUserContext()]);
  const photos = await getVillaHeroUrls(villas.map((v) => v.id)).catch((): Record<string, string> => ({}));
  const byId = new Map(villas.map((v) => [v.id, v]));
  return {
    photos,
    nameOf: (id: string | null, code?: string | null) => (id && (byId.get(id)?.name || byId.get(id)?.unitCode)) || code || "Villa",
    places: villas.map((v) => ({ id: v.id, label: v.name ? `${v.unitCode}, ${v.name}` : `${v.unitCode}, ${v.projectName}` })),
    canWrite: hasPermission(ctx, "maintenance_intelligence.write"),
    canPlan: hasPermission(ctx, "maintenance_intelligence.generate"),
    canSolve: hasPermission(ctx, "maintenance_risk.manage"),
  };
}
