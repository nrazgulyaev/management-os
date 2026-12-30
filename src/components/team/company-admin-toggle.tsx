"use client";

import { askConfirm } from "@/components/ui/ask";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { setCompanyAdminAction } from "@/features/team/company-admin-actions";

export function CompanyAdminToggle({
  userId,
  userEmail,
  isAdmin,
  isSelf,
}: {
  userId: string;
  userEmail: string;
  isAdmin: boolean;
  isSelf: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  async function toggle() {
    const makeAdmin = !isAdmin;
    if (!makeAdmin && isSelf && !(await askConfirm("Remove your own administrator rights in this company?", "Remove my rights", { danger: true }))) return;
    setError(null);
    startTransition(async () => {
      const r = await setCompanyAdminAction({ userId, makeAdmin });
      if (!r.ok) {
        setError(r.error);
        return;
      }
      router.refresh();
    });
  }

  return (
    <div className="flex flex-col gap-2">
      <p className="text-sm">
        {isAdmin ? (
          <>
            <strong>{userEmail}</strong> is a company administrator: full access to everything in this
            company, including adding staff and changing roles.
          </>
        ) : (
          <>
            <strong>{userEmail}</strong> is not a company administrator.
          </>
        )}
      </p>
      <div>
        <Button variant={isAdmin ? "secondary" : "primary"} onClick={toggle} disabled={pending}>
          {pending ? "Saving…" : isAdmin ? "Remove administrator rights" : "Make company administrator"}
        </Button>
      </div>
      {error && <p className="text-xs text-danger">{error}</p>}
    </div>
  );
}
