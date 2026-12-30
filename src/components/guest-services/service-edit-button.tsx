"use client";

/** "Change" on a menu row: the service in a window. Its choices are on the service page, where the name leads. */

import * as React from "react";
import { useRouter } from "next/navigation";
import type { GuestService } from "@/lib/db/schema/guest-services";
import { EntityModal } from "@/components/forms/entity-modal";
import { ServiceEditorForm, type CategoryOption, type ProjectOption, type VillaOption } from "./service-editor";

export function ServiceEditButton({
  service,
  categories,
  projects,
  villas,
}: {
  service: GuestService;
  categories: CategoryOption[];
  projects: ProjectOption[];
  villas: VillaOption[];
}) {
  const [open, setOpen] = React.useState(false);
  const router = useRouter();
  const close = React.useCallback(() => setOpen(false), []);
  const saved = React.useCallback(() => {
    setOpen(false);
    router.refresh();
  }, [router]);

  return (
    <>
      <button type="button" className="btn btn-secondary btn-sm" onClick={() => setOpen(true)} data-testid="guest-service-edit-trigger">
        Change
      </button>
      <EntityModal open={open} onClose={close} title={service.name} size="lg">
        <div className="pop-wrap">
          <ServiceEditorForm service={service} categories={categories} projects={projects} villas={villas} onSuccess={saved} onCancel={close} />
        </div>
      </EntityModal>
    </>
  );
}
