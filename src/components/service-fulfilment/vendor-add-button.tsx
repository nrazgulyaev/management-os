"use client";

import { ModalFirstAddButton } from "@/components/ui/primitives/modal-first-add-button";
import type { ServiceVendor } from "@/lib/db/schema/service-fulfilment";
import { SupplierForm } from "./supplier-form";

export function VendorAddButton() {
  return (
    <ModalFirstAddButton
      label="New supplier"
      modalTitle="New supplier"
      formComponent={SupplierForm}
      formProps={{}}
      newRouteHref="/dashboard/service-fulfilment/vendors/new"
      size="lg"
      testId="service-vendor-add-trigger"
    />
  );
}

export function SupplierEditButton({ supplier }: { supplier: ServiceVendor }) {
  return <ModalFirstAddButton label="Change" modalTitle={supplier.displayName} formComponent={SupplierForm} formProps={{ supplier }} size="lg" variant="secondary" hideIcon />;
}
