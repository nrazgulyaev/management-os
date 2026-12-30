import Link from "next/link";
import { WorkHead } from "@/components/dashboard/work-page";
import type { Places } from "@/components/villa-guides/guide-forms";
import type { Anchor } from "@/components/villa-guides/kinds";
import { getCurrentUserContext, hasPermission } from "@/features/auth/permissions";
import { listProjects } from "@/features/projects/services";
import { listVillas } from "@/features/villas/services";

export const HOME = "/dashboard/villa-guides";
const TABS = [
  ["", "By villa"],
  ["/sections", "Pages"],
  ["/wifi", "Wi-Fi"],
  ["/emergency-contacts", "Contacts"],
  ["/neighborhood", "Nearby"],
] as const;

export function GuideHead({ on, title, lead, actions }: { on: (typeof TABS)[number][0]; title: string; lead: string; actions?: React.ReactNode }) {
  return (
    <>
      <WorkHead crumb={{ href: "/dashboard/guest-stays", label: "Guest stays" }} title={title} lead={lead} actions={actions} />
      <nav className="work-seg site-seg" aria-label="Villa guides">
        {TABS.map(([path, label]) => (
          <Link key={path} href={`${HOME}${path}`} aria-current={path === on ? "page" : undefined}>
            {label}
          </Link>
        ))}
      </nav>
    </>
  );
}

export async function loadGuidePlaces() {
  const [villas, projects, ctx] = await Promise.all([listVillas(), listProjects(), getCurrentUserContext()]);
  const places: Places = {
    complexes: projects.map((p) => ({ id: p.id, label: p.name })),
    villas: villas.map((v) => ({ id: v.id, label: v.name ? `${v.unitCode}, ${v.name}` : `${v.unitCode}, ${v.projectName}`, projectId: v.projectId })),
  };
  return { villas, places, canWrite: hasPermission(ctx, "villa_guide.write") };
}

/** Records under the complex or the villa they are written for: complexes first. */
export function byPlace<T extends Anchor>(rows: T[], places: Places): { key: string; title: string; note?: string; rows: T[] }[] {
  const out = [
    ...places.complexes.map((p) => ({ key: p.id, title: p.label, note: "Every villa of the complex", rows: rows.filter((r) => !r.villaId && r.projectId === p.id) })),
    ...places.villas.map((v) => ({ key: v.id, title: v.label, note: "Only this villa", rows: rows.filter((r) => r.villaId === v.id) })),
    { key: "none", title: "Not linked to a villa", note: "Guests do not see it", rows: rows.filter((r) => !r.villaId && !r.projectId) },
  ];
  return out.filter((g) => g.rows.length > 0);
}
