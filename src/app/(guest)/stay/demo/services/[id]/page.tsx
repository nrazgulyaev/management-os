import Link from "next/link";
import { notFound } from "next/navigation";
import { StayShell } from "@/components/layout/stay-shell";
import { StayHeader } from "@/components/stay/stay-ui";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ArrowLeft } from "lucide-react";
import {
  DEMO_SERVICES,
  DEMO_STAY,
} from "@/features/demo-data/stay-demo-content";

export const metadata = { title: "Service request · demo" };

export default async function StayDemoServiceDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const service = DEMO_SERVICES.find((s) => s.id === id);
  if (!service) notFound();

  return (
    <StayShell
      villaName={DEMO_STAY.villaName}
      dates="25 Apr → 29 Apr"
      basePath="/stay/demo"
    >
      <div className="flex flex-col gap-8">
        <StayHeader title={service.name} backHref="/stay/demo/services" lead={`${service.description} From ${service.priceLabel}.`} />

        <form
          action="/stay/demo/services"
          className="rounded-lg border border-line-soft bg-surface p-6 flex flex-col gap-4"
        >
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <label className="flex flex-col gap-1">
              <span className="text-label">Date</span>
              <input
                type="date"
                name="date"
                disabled
                defaultValue="2026-04-26"
                className="h-10 rounded-md border border-line-soft bg-canvas px-3 text-sm text-ink"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-label">Time</span>
              <input
                type="time"
                name="time"
                disabled
                defaultValue="08:30"
                className="h-10 rounded-md border border-line-soft bg-canvas px-3 text-sm text-ink"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-label">Guests / quantity</span>
              <input
                type="number"
                name="quantity"
                disabled
                defaultValue={4}
                min={1}
                max={20}
                className="h-10 rounded-md border border-line-soft bg-canvas px-3 text-sm text-ink"
              />
            </label>
            <label className="flex flex-col gap-1 md:col-span-2">
              <span className="text-label">Note</span>
              <textarea
                name="note"
                disabled
                defaultValue="Demo note — would be sent to the concierge team."
                rows={3}
                className="rounded-md border border-line-soft bg-canvas px-3 py-2 text-sm text-ink"
              />
            </label>
          </div>


          <div className="flex justify-end">
            <Button type="button" disabled>
              Add request (demo)
            </Button>
          </div>
        </form>
      </div>
    </StayShell>
  );
}
