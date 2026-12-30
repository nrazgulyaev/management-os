import "server-only";
import type { ReactNode } from "react";
import { CabinetGate } from "@/components/keystone/cabinet-gate";
import { accessKeyFor } from "@/config/navigation/page-access";
import { getCabinetAccess } from "./access";

/** Whether this person's role opens a dashboard page: for links outside the menu. */
export async function pageOpener(): Promise<(href: string) => boolean> {
  const access = await getCabinetAccess().catch(() => null);
  return (href) => {
    const key = accessKeyFor(href);
    return !access || !key || access.canSee(key);
  };
}

/**
 * The layout of a dashboard section: closes every page below it to roles that
 * `page-access.ts` does not let in. Server actions keep their own checks.
 */
export function sectionGate(href: string, name: string) {
  const key = accessKeyFor(href);
  if (!key) throw new Error(`No access rule for ${href}`);
  return async function SectionLayout({ children }: { children: ReactNode }) {
    const { canSee } = await getCabinetAccess();
    return canSee(key) ? <>{children}</> : <CabinetGate cabinet={name} />;
  };
}
