import { CalendarBlockForm } from "@/components/availability/calendar-block-form";
import { WorkHead } from "@/components/dashboard/work-page";
import { listVillas } from "@/features/villas/services";

export const metadata = { title: "Close days" };
export const dynamic = "force-dynamic";

export default async function NewBlockPage() {
  const villas = await listVillas();
  return (
    <div className="work">
      <WorkHead crumb={{ href: "/dashboard/availability/blocks", label: "Closed days" }} title="Close days" lead="For repairs, a big cleaning or days you keep for yourself. Guests cannot book them." />
      <div className="sheet-form">
        <CalendarBlockForm villas={villas.map((v) => ({ id: v.id, label: `${v.unitCode} · ${v.projectName}` }))} />
      </div>
    </div>
  );
}
