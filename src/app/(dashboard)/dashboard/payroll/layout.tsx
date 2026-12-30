import type { ReactNode } from "react";
import { requireCabinetAccess } from "@/features/keystone/access";
import { CabinetGate } from "@/components/keystone/cabinet-gate";

/** Pay of the whole team: the same people as Finance may open it, on every page below. */
export default async function PayrollLayout({ children }: { children: ReactNode }) {
  const { allowed } = await requireCabinetAccess("finance");
  if (!allowed) return <CabinetGate cabinet="Finance" />;
  return <>{children}</>;
}
