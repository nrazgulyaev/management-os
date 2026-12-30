import Link from "next/link";
import { WorkHead } from "@/components/dashboard/work-page";
import { getCurrentUserContext, hasPermission } from "@/features/auth/permissions";
import { getVillaHeroUrls } from "@/features/owner-portal/get-owner-insights";
import { listProjects } from "@/features/projects/services";
import { listVillas } from "@/features/villas/services";

export const HOME = "/dashboard/owner-stays";
const TABS = [
  ["", "Stays"],
  ["/policies", "Rules"],
  ["/equivalence-groups", "Similar villas"],
  ["/finance-bridge", "Charges"],
] as const;

export function StaysHead({ on, title, lead, actions }: { on: (typeof TABS)[number][0]; title: string; lead: string; actions?: React.ReactNode }) {
  return (
    <>
      <WorkHead crumb={{ href: "/dashboard/owners", label: "Owners" }} title={title} lead={lead} actions={actions} />
      <nav className="work-seg site-seg" aria-label="Owner stays">
        {TABS.map(([path, label]) => (
          <Link key={path} href={`${HOME}${path}`} aria-current={path === on ? "page" : undefined}>
            {label}
          </Link>
        ))}
      </nav>
    </>
  );
}

export async function loadVillas() {
  const [villas, projects, ctx] = await Promise.all([listVillas(), listProjects(), getCurrentUserContext()]);
  const photos = await getVillaHeroUrls(villas.map((v) => v.id)).catch((): Record<string, string> => ({}));
  const byId = new Map(villas.map((v) => [v.id, v]));
  return {
    villas,
    photos,
    nameOf: (id: string, code?: string | null) => byId.get(id)?.name ?? byId.get(id)?.unitCode ?? code ?? "Villa",
    complexes: projects.map((p) => ({ id: p.id, label: p.name })),
    places: villas.map((v) => ({ id: v.id, label: v.name ? `${v.unitCode}, ${v.name}` : `${v.unitCode}, ${v.projectName}` })),
    canApprove: hasPermission(ctx, "owner_stay.approve"),
    canMove: hasPermission(ctx, "relocation.manage"),
  };
}
