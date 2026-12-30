import { AccessForbidden } from "@/components/auth/access-forbidden";
import { WorkHead } from "@/components/dashboard/work-page";
import { AuthorizationError, requirePermission } from "@/features/auth/permissions";
import { listVillas } from "@/features/villas/services";
import { baliDate } from "@/lib/stay-dates";
import { CRUMB, HOME } from "../_rows";
import { CreateDirectBookingForm } from "./form";

export const metadata = { title: "Hold dates for a guest" };
export const dynamic = "force-dynamic";

export default async function NewDirectBookingPage() {
  try {
    await requirePermission("direct_booking.write");
  } catch (err) {
    if (err instanceof AuthorizationError) return <AccessForbidden backHref={HOME} backLabel="Direct bookings" />;
    throw err;
  }
  const villas = await listVillas();
  return (
    <div className="work case-page">
      <WorkHead crumb={CRUMB} title="Hold dates for a guest" lead="For a guest who wrote or called you directly. The dates close on every channel at once." />
      <CreateDirectBookingForm today={baliDate()} villas={villas.map((v) => ({ id: v.id, label: [v.unitCode, v.name, v.projectName].filter(Boolean).join(", ") }))} />
    </div>
  );
}
