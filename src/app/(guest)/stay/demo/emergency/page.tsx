import Link from "next/link";
import { StayShell } from "@/components/layout/stay-shell";
import { StayHeader } from "@/components/stay/stay-ui";
import { Badge } from "@/components/ui/badge";
import { ArrowLeft, ShieldAlert } from "lucide-react";
import {
  DEMO_EMERGENCY_CONTACTS,
  DEMO_STAY,
} from "@/features/demo-data/stay-demo-content";

export const metadata = { title: "Emergency · demo" };

export default function StayDemoEmergencyPage() {
  return (
    <StayShell
      villaName={DEMO_STAY.villaName}
      dates="25 Apr → 29 Apr"
      basePath="/stay/demo"
    >
      <div className="flex flex-col gap-8">
        <StayHeader title="Help and contacts" backHref="/stay/demo" lead="Who to call, at any hour." />

        <ul className="rounded-md border border-line-soft bg-surface divide-y divide-line-soft">
          {DEMO_EMERGENCY_CONTACTS.map((c) => (
            <li
              key={c.label}
              className="p-5 flex items-center justify-between gap-3"
            >
              <div className="text-sm text-ink">{c.label}</div>
              <div className="font-mono text-sm text-ink tabular-nums">
                {c.value}
              </div>
            </li>
          ))}
        </ul>

        <section className="rounded-md border border-warning/40 bg-warning-weak/30 p-5 text-sm text-ink-secondary leading-relaxed">
          <strong className="text-ink">If unsure:</strong> call the villa
          manager first. They speak English + Bahasa Indonesia and will
          coordinate the right help.
        </section>
      </div>
    </StayShell>
  );
}
