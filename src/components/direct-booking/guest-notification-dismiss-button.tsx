"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { guestArchiveNotificationAction } from "@/features/direct-booking/guest-status-actions";
import { siteText } from "@/features/booking-site/i18n";
import type { SiteLang } from "@/features/booking-site/pure";

/**
 * Guest-side "Dismiss" control for a single status-page notification.
 * Calls the `"use server"` archive action by hold token + notification id;
 * the page's `archived` filter then hides the item on the next render.
 */
export function GuestNotificationDismissButton({
  token,
  notificationId,
  lang = "en",
}: {
  token: string;
  notificationId: string;
  lang?: SiteLang;
}) {
  const t = siteText(lang);
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  return (
    <div className="self-start">
      <button
        type="button"
        disabled={pending}
        onClick={() => {
          setError(null);
          startTransition(async () => {
            const out = await guestArchiveNotificationAction(
              token,
              notificationId,
            );
            if (out.ok) {
              router.refresh();
            } else {
              setError(t.book.failed);
            }
          });
        }}
        className="text-[11px] text-ink-tertiary hover:text-ink underline-offset-4 hover:underline disabled:opacity-50"
      >
        {pending ? t.status.dismissing : t.status.dismiss}
      </button>
      {error && <span className="ml-2 text-[11px] text-danger">{error}</span>}
    </div>
  );
}
