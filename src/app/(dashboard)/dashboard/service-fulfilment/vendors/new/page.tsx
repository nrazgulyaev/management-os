import { WorkHead } from "@/components/dashboard/work-page";
import { SupplierForm } from "@/components/service-fulfilment/supplier-form";

export const metadata = { title: "New supplier" };
export const dynamic = "force-dynamic";

export default function NewVendorPage() {
  return (
    <div className="work">
      <WorkHead crumb={{ href: "/dashboard/service-fulfilment/vendors", label: "Suppliers" }} title="New supplier" lead="After saving, add what they do for us and what they take for it." />
      <SupplierForm />
    </div>
  );
}
