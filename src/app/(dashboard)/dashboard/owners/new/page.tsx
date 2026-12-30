import { WorkHead } from "@/components/dashboard/work-page";
import { DbStatusNotice } from "@/components/admin/db-status";
import { OwnerForm } from "./form";

export const metadata = { title: "New owner" };

export default function NewOwnerPage() {
  return (
    <div className="work">
      <WorkHead crumb={{ href: "/dashboard/owners", label: "Owners" }} title="New owner" lead="Documents and shares in the villas are added on the owner's page after this." />
      <DbStatusNotice />
      <div className="sheet-form">
        <OwnerForm mode="create" />
      </div>
    </div>
  );
}
