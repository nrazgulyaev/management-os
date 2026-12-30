"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { OnboardOwnerModal } from "@/components/owners/onboard-modal";
import { onboardOwnerAction } from "@/features/owners/actions";

/** Adds an owner and goes on to their agreement. */
export function OnboardOwnerLauncher({ availableVillas }: { availableVillas: { id: string; label: string }[] }) {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  return (
    <>
      <Button onClick={() => setOpen(true)} data-testid="owner-add-trigger">
        <Plus className="w-4 h-4" strokeWidth={1.75} />
        New owner
      </Button>
      <OnboardOwnerModal
        open={open}
        onOpenChange={setOpen}
        availableVillas={availableVillas}
        onSubmit={async (values) => {
          const res = await onboardOwnerAction(values);
          if (!res.ok) return res.error;
          setOpen(false);
          router.push(`/dashboard/owners/agreements#${res.ownerId}`);
          return null;
        }}
      />
    </>
  );
}
