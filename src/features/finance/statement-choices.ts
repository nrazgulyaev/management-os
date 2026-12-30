import "server-only";
import { listOwners } from "@/features/owners/services";
import { listProjects } from "@/features/projects/services";
import { listVillas } from "@/features/villas/services";
import { baliDate } from "@/lib/stay-dates";
import { listStatementPeriods } from "./services";
import { getStatementSettings } from "./statement-settings";

export interface StatementChoices {
  owners: { id: string; label: string }[];
  months: { id: string; label: string }[];
  places: { group: string; items: { key: string; label: string }[] }[];
  /** Null when statements are worked out from bookings: those are always in rupiah. */
  currency: string | null;
}

/** What the form of a new owner statement can choose from. The newest month that has ended comes first. */
export async function statementChoices(): Promise<StatementChoices> {
  const [owners, villas, projects, periods, settings] = await Promise.all([listOwners(), listVillas(), listProjects(), listStatementPeriods(), getStatementSettings()]);
  const today = baliDate();
  const open = periods.filter((p) => p.status !== "locked");
  const months = [...open.filter((p) => p.periodEnd < today), ...open.filter((p) => p.periodEnd >= today).reverse()];
  const places = [
    { group: "One complex", items: projects.map((p) => ({ key: `project:${p.id}`, label: p.name })) },
    ...projects.map((p) => ({
      group: p.name,
      items: villas.filter((v) => v.projectName === p.name).map((v) => ({ key: `villa:${v.id}`, label: !v.name || v.name === v.unitCode ? v.unitCode : `${v.unitCode}, ${v.name}` })),
    })),
  ];
  return {
    owners: owners.filter((o) => o.status !== "archived").map((o) => ({ id: o.id, label: o.displayName })),
    months: months.map((p) => ({ id: p.id, label: p.label })),
    places: places.filter((g) => g.items.length > 0),
    currency: settings.revenueSource === "bookings" ? null : settings.statementCurrency,
  };
}
