"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { installStandardSetupAction } from "@/lib/development/server/standard-setup-actions";

/**
 * "Install standard setup" — adds the standard cost categories (Land, Design,
 * Permits, Construction, ...), asset types (Villa, Apartment, ...), contract
 * templates and payment schemes missing for this company. Safe to press twice.
 */
export function InstallStandardSetupButton({
  label = "Install standard setup",
  variant = "secondary",
}: {
  label?: string;
  variant?: "primary" | "secondary";
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [message, setMessage] = useState<string | null>(null);
  const [isError, setIsError] = useState(false);

  return (
    <span className="inline-flex items-center gap-2">
      <Button
        type="button"
        size="sm"
        variant={variant}
        disabled={pending}
        data-testid="install-standard-setup"
        onClick={() => {
          setMessage(null);
          startTransition(async () => {
            const res = await installStandardSetupAction();
            if (!res.ok) {
              setIsError(true);
              setMessage(res.error);
              return;
            }
            setIsError(false);
            const parts = [
              [res.categoriesAdded, "categories"],
              [res.assetTypesAdded, "asset types"],
              [res.templatesAdded, "contract templates"],
              [res.schemesAdded, "payment schemes"],
            ]
              .filter(([n]) => Number(n) > 0)
              .map(([n, l]) => `${n} ${l}`);
            setMessage(
              parts.length === 0
                ? "Everything is already set up."
                : `Added ${parts.join(", ")}.`,
            );
            router.refresh();
          });
        }}
      >
        {pending ? (
          <Loader2 className="w-4 h-4 animate-spin" />
        ) : (
          <Sparkles className="w-4 h-4" strokeWidth={1.75} />
        )}
        <span className="ml-1">{label}</span>
      </Button>
      {message && (
        <span className={`text-[12px] ${isError ? "text-danger" : "text-ink-3"}`} role="status">
          {message}
        </span>
      )}
    </span>
  );
}
