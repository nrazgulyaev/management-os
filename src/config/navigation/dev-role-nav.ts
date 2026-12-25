import type { DashboardNavGroup } from "./management";

/**
 * Development OS for one staff role: the sections of the job, and the person's
 * own cabinet as the first page. Administrator and executive see everything.
 * Focus only: every other section stays under "More".
 */
const DEV_ROLES: Record<string, { cabinet: string; sections: string[] }> = {
  project_manager: { cabinet: "project-manager", sections: ["Home", "Projects", "Purchasing", "Finance", "Assistants"] },
  site_supervisor: { cabinet: "site-supervisor", sections: ["Home", "Projects", "Purchasing"] },
  qs_analyst: { cabinet: "qs", sections: ["Home", "Projects", "Purchasing", "Finance"] },
  procurement_manager: { cabinet: "procurement-manager", sections: ["Home", "Purchasing", "Projects", "Finance"] },
  warehouse_manager: { cabinet: "warehouse-manager", sections: ["Home", "Purchasing", "Projects"] },
  cfo_accountant: { cabinet: "cfo-accountant", sections: ["Home", "Finance", "Investors", "Sales", "Purchasing"] },
  sales_manager: { cabinet: "sales-manager", sections: ["Home", "Sales", "Marketing"] },
  marketing_staff: { cabinet: "marketing-staff", sections: ["Home", "Marketing", "Sales"] },
};

export function devNavFor(
  nav: DashboardNavGroup[],
  roles: readonly string[],
  primary: string | null,
): { groups: DashboardNavGroup[]; focus: string[] | null } {
  if (roles.length === 0 || roles.some((r) => !DEV_ROLES[r])) return { groups: nav, focus: null };
  const mine = DEV_ROLES[primary && roles.includes(primary) ? primary : roles[0]];
  const own = `/development-os/cabinets/${mine.cabinet}`;
  const groups = nav.map((g) =>
    g.title === "Home"
      ? {
          ...g,
          items: [
            { href: own, label: "My day" },
            ...g.items.filter((i) => i.href !== "/development-os/cabinets/my-cabinet"),
          ],
        }
      : { ...g, items: g.items.filter((i) => i.href !== own) },
  );
  return { groups, focus: [...new Set(roles.flatMap((r) => DEV_ROLES[r].sections))] };
}
