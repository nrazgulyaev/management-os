"use client";

import { useRouter } from "next/navigation";
import { Problem, useSave } from "@/components/finance/finance-form";
import { finishOnboardingAction } from "@/features/keystone/actions";

/** Closes the first steps: the home page stops offering them. */
export function SetupFinishButton({ done }: { done: boolean }) {
  const router = useRouter();
  const { busy, error, run } = useSave();
  return (
    <>
      <button
        type="button"
        disabled={busy}
        className={done ? "btn btn-primary" : "btn btn-ghost"}
        onClick={() =>
          run(async () => {
            const r = await finishOnboardingAction({ mode: done ? "complete" : "skip" });
            if (!r.ok) return { ok: false, error: r.error };
            router.push("/dashboard");
            return { ok: true };
          })
        }
      >
        {done ? "All is ready" : "Do it later"}
      </button>
      <Problem>{error}</Problem>
    </>
  );
}
