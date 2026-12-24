import Link from "next/link";
import { StayShell } from "@/components/layout/stay-shell";
import { StayHeader } from "@/components/stay/stay-ui";
import { Badge } from "@/components/ui/badge";
import { ArrowLeft, BookOpen } from "lucide-react";
import {
  DEMO_GUIDE_SECTIONS,
  DEMO_STAY,
} from "@/features/demo-data/stay-demo-content";

export const metadata = { title: "Villa guide · demo" };

export default function StayDemoGuidePage() {
  return (
    <StayShell
      villaName={DEMO_STAY.villaName}
      dates="25 Apr → 29 Apr"
      basePath="/stay/demo"
    >
      <div className="flex flex-col gap-8">
        <StayHeader title="Villa guide" backHref="/stay/demo" lead="Appliances, air conditioning, the pool and a few local quirks." />

        <div className="flex flex-col gap-6">
          {DEMO_GUIDE_SECTIONS.map((s) => (
            <section
              key={s.id}
              id={s.id}
              className="rounded-md border border-line-soft bg-surface p-6"
            >
              <h2 className="text-base font-medium text-ink mb-3">{s.title}</h2>
              <ul className="list-disc pl-5 text-sm text-ink-secondary space-y-2 leading-relaxed">
                {s.bullets.map((b) => (
                  <li key={b}>{b}</li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      </div>
    </StayShell>
  );
}
