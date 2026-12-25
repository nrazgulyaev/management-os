import { PhotoCard } from "@/components/portal/portal-blocks";
import { builtPct, handoverDate, paidPct, usd, villaPhoto } from "@/components/buyer-portal/villa-blocks";
import { nextInstallment, type BuyerUnitDetail } from "@/lib/buyer-portal/units";
import { humanize, showDate } from "@/lib/display";

export function VillaCards({ units }: { units: BuyerUnitDetail[] }) {
  return (
    <div className="villa-grid">
      {units.map((u) => {
        const built = builtPct(u);
        const next = nextInstallment(u.money.schedule);
        const handover = handoverDate(u);
        const facts: [string, string][] = [["Project", u.project.name]];
        if (u.money.milestoneCount > 0) facts.push(["Paid", `${paidPct(u.money)}% of ${usd(u.money.expectedUsdMinor)}`]);
        if (next?.dueDate) facts.push(["Next payment", `${usd(next.amountUsdMinor - next.paidUsdMinor)} on ${showDate(next.dueDate)}`]);
        if (u.assignment.handedOverAt) facts.push(["Handed over", showDate(u.assignment.handedOverAt)]);
        else if (handover) facts.push(["Handover", showDate(handover)]);
        return (
          <PhotoCard
            key={u.unit.id}
            href={`/buyer-portal/units/${u.unit.id}`}
            photo={villaPhoto(u) ?? "/os/project-aerial.webp"}
            badge={humanize(u.assignment.status)}
            title={u.unit.label}
            value={built !== null ? `${built}% built` : undefined}
            pct={built}
            facts={facts}
          />
        );
      })}
    </div>
  );
}
