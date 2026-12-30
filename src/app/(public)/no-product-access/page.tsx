import { Lock, Mail } from "lucide-react";
import { Button } from "@/components/ui/button";
import { currentPlatform } from "@/features/auth/landing";
import { signOutAction } from "@/features/auth/actions";

export const metadata = { title: "No product access" };
export const dynamic = "force-dynamic";

const SYSTEM: Record<string, string> = {
  management: "Management OS",
  development: "Development OS",
  platform: "Subscription",
};
const FROM: Record<string, string> = {
  mgmt: "management",
  dev: "development",
  "owner-portal": "management",
  "investor-portal": "development",
  "buyer-portal": "development",
};

/**
 * Stage 10.H — signed in, but this account cannot use the system on this
 * address (company has no such product, no staff role, not an operator).
 * It says so and offers to sign out; it never forwards to another system.
 */
export default async function NoProductAccessPage({
  searchParams,
}: {
  searchParams: Promise<{ from?: string }>;
}) {
  const { from } = await searchParams;
  const platform = (await currentPlatform()) ?? FROM[from ?? ""];
  const system = SYSTEM[platform ?? ""] ?? "this system";
  return (
    <div className="min-h-[60vh] flex items-center justify-center px-6 py-16">
      <div className="max-w-md w-full">
        <div className="rounded-md border border-line-soft bg-surface p-8 flex flex-col gap-6">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-sm bg-warning-weak flex items-center justify-center">
              <Lock className="w-5 h-5 text-warning" strokeWidth={1.75} />
            </div>
            <h1 className="text-display text-xl font-medium text-ink">
              No product access
            </h1>
          </div>

          <p className="text-sm text-ink-secondary leading-relaxed">
            You&apos;re signed in, but this account can&apos;t open {system}.
            If you use another Arconique system, sign in on its own address.
          </p>

          <div className="rounded-md bg-muted/40 px-4 py-3 text-xs text-ink-secondary leading-relaxed flex items-start gap-2">
            <Mail
              className="w-3.5 h-3.5 text-ink-tertiary mt-0.5 shrink-0"
              strokeWidth={1.75}
            />
            <span>
              If you should have access, ask the administrator of your
              company to add you.
            </span>
          </div>

          <div className="flex items-center gap-2 pt-2 flex-wrap">
            <form action={signOutAction}>
              <Button type="submit" variant="secondary">
                Sign out
              </Button>
            </form>
          </div>
        </div>
      </div>
    </div>
  );
}
