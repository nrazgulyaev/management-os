import { humanize } from "@/lib/display";
import Link from "next/link";
import { StayShell } from "@/components/layout/stay-shell";
import { StayHeader } from "@/components/stay/stay-ui";
import { Badge } from "@/components/ui/badge";
import { ArrowLeft, Map } from "lucide-react";
import {
  DEMO_NEIGHBORHOOD,
  DEMO_STAY,
} from "@/features/demo-data/stay-demo-content";

export const metadata = { title: "Neighborhood · demo" };

export default function StayDemoNeighborhoodPage() {
  return (
    <StayShell
      villaName={DEMO_STAY.villaName}
      dates="25 Apr → 29 Apr"
      basePath="/stay/demo"
    >
      <div className="flex flex-col gap-8">
        <StayHeader title="Nearby" backHref="/stay/demo" lead="Places our team likes, all within walking distance." />

        <ul className="rounded-md border border-line-soft bg-surface divide-y divide-line-soft">
          {DEMO_NEIGHBORHOOD.map((p) => (
            <li
              key={p.name}
              className="p-5 flex items-start justify-between gap-3"
            >
              <div>
                <div className="text-sm font-medium text-ink">{p.name}</div>
                <div className="text-xs text-ink-tertiary mt-0.5">
                  {humanize(p.type)} · {p.walkMins} min walk
                </div>
                <p className="text-sm text-ink-secondary mt-1.5 leading-relaxed">
                  {p.note}
                </p>
              </div>
            </li>
          ))}
        </ul>
      </div>
    </StayShell>
  );
}
