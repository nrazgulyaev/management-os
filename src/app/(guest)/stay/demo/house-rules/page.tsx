import Link from "next/link";
import { StayShell } from "@/components/layout/stay-shell";
import { StayHeader } from "@/components/stay/stay-ui";
import { Badge } from "@/components/ui/badge";
import { ArrowLeft, ScrollText } from "lucide-react";
import {
  DEMO_HOUSE_RULES,
  DEMO_STAY,
} from "@/features/demo-data/stay-demo-content";

export const metadata = { title: "House rules · demo" };

export default function StayDemoHouseRulesPage() {
  return (
    <StayShell
      villaName={DEMO_STAY.villaName}
      dates="25 Apr → 29 Apr"
      basePath="/stay/demo"
    >
      <div className="flex flex-col gap-8">
        <StayHeader title="House rules" backHref="/stay/demo" />

        <ul className="rounded-md border border-line-soft bg-surface divide-y divide-line-soft">
          {DEMO_HOUSE_RULES.map((r) => (
            <li key={r.title} className="p-5">
              <div className="text-sm font-medium text-ink">{r.title}</div>
              <p className="text-sm text-ink-secondary mt-1.5 leading-relaxed">
                {r.body}
              </p>
            </li>
          ))}
        </ul>
      </div>
    </StayShell>
  );
}
