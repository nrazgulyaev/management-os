import { WorkCard, WorkHead } from "@/components/dashboard/work-page";
import { SettingsRowActions } from "@/components/dashboard/settings/settings-row-actions";
import { SupplierRows } from "@/components/service-fulfilment/supplier-rows";
import { VendorAddButton } from "@/components/service-fulfilment/vendor-add-button";
import { NoItemsYet } from "@/components/ui/primitives";
import { listServiceVendors } from "@/features/service-fulfilment/services";
import type { ServiceVendor } from "@/lib/db/schema/service-fulfilment";

export const metadata = { title: "Suppliers of services" };
export const dynamic = "force-dynamic";

const menu = (v: ServiceVendor) => (
  <SettingsRowActions
    kind="service_vendor"
    row={{
      id: v.id,
      displayName: v.displayName,
      detailHref: `/dashboard/service-fulfilment/vendors/${v.id}`,
      values: {
        displayName: v.displayName,
        legalName: v.legalName ?? "",
        vendorType: v.vendorType,
        contactName: v.contactName ?? "",
        contactPhone: v.contactPhone ?? "",
        contactEmail: v.contactEmail ?? "",
        serviceArea: v.serviceArea ?? "",
        internalNotes: v.internalNotes ?? "",
      },
    }}
  />
);

export default async function VendorsListPage() {
  const suppliers = await listServiceVendors();
  const now = suppliers.filter((v) => v.status !== "archived");
  const before = suppliers.filter((v) => v.status === "archived");
  return (
    <div className="work">
      <WorkHead
        crumb={{ href: "/dashboard/service-fulfilment", label: "Who does the work" }}
        title="Suppliers"
        lead="Drivers, chefs, masseurs, laundries: everybody who does services for guests."
        actions={suppliers.length > 0 && <VendorAddButton />}
      />
      {suppliers.length === 0 ? (
        <NoItemsYet
          entityLabel="suppliers"
          description="Add the drivers, chefs and laundries you work with. Then you can give them jobs and keep their bills in one place."
          addHref="/dashboard/service-fulfilment/vendors/new"
          addLabel="New supplier"
        />
      ) : (
        [
          { title: "We work with", rows: now },
          { title: "Removed", rows: before },
        ]
          .filter((g) => g.rows.length > 0)
          .map((g) => (
            <WorkCard key={g.title} title={g.title} count={g.rows.length}>
              <SupplierRows suppliers={g.rows} action={menu} />
            </WorkCard>
          ))
      )}
    </div>
  );
}
