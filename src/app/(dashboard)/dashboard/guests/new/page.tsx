import { WorkHead } from "@/components/dashboard/work-page";
import { DbStatusNotice } from "@/components/admin/db-status";
import { GuestForm } from "@/features/guests/form";

export const metadata = { title: "New guest" };

export default function NewGuestPage() {
  return (
    <div className="work">
      <WorkHead crumb={{ href: "/dashboard/guests", label: "Guests" }} title="New guest" lead="How to reach the guest. You can choose this guest in a booking later." />
      <DbStatusNotice />
      <div className="sheet-form">
        <GuestForm />
      </div>
    </div>
  );
}
