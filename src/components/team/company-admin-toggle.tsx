"use client";

import { askConfirm } from "@/components/ui/ask";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { setCompanyAdminAction } from "@/features/team/company-admin-actions";

export function CompanyAdminToggle({
  userId,
  userName,
  isAdmin,
  isSelf,
}: {
  userId: string;
  userName: string;
  isAdmin: boolean;
  isSelf: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  async function toggle() {
    const makeAdmin = !isAdmin;
    const sure = makeAdmin
      ? await askConfirm(`Make ${userName} an administrator? They will see all money and be able to change everyone's access.`, "Make an administrator")
      : await askConfirm(isSelf ? "Take away your own administrator right? You will not be able to return it yourself." : `Take the administrator right from ${userName}? Their other roles stay.`, "Take away", { danger: true });
    if (!sure) return;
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
    <>
      <p className="case-none">
        {isAdmin ? `${userName} opens everything in the company, adds people and changes roles.` : "An administrator opens everything in the company, adds people and changes roles."}
      </p>
      <div className="set-go">
        <Button variant="secondary" onClick={toggle} disabled={pending}>
          {pending ? "Saving…" : isAdmin ? "Take this right away" : "Make an administrator"}
        </Button>
      </div>
      {error && (
        <p className="sheet-problem" role="alert">
          {error}
        </p>
      )}
    </>
  );
}
