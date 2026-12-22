import { getHoldTokenBranding } from "@/lib/branding/branding-queries";
import { GuestShell } from "@/components/layout/guest-shell";
import { Section } from "@/components/ui/section";
import { Badge } from "@/components/ui/badge";

export const metadata = { title: "Hold cancelled" };
export const dynamic = "force-dynamic";

export default async function HoldCancelledPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const brand = await getHoldTokenBranding((await params).token);
  // A white-labelled org never points its guest at an Arconique mailbox.
  const contact = brand.isCustom ? brand.supportEmail : "concierge@arconique.com";
  return (
    <GuestShell brand={brand} villaName={brand.displayName}>
      <div className="flex flex-col gap-6">
        <header className="flex flex-col gap-2">
          <Badge tone="neutral">Cancelled</Badge>
          <h1 className="text-display text-2xl md:text-3xl font-medium text-ink">
            Hold cancelled
          </h1>
          <p className="text-sm text-ink-secondary max-w-prose">
            We've released the dates. You're welcome to start a new search any
            time.
          </p>
        </header>
        <Section eyebrow="Need a hand" title="Concierge">
          <p className="text-sm text-ink-secondary">
            {contact ? (
              <>
                Email{" "}
                <a href={`mailto:${contact}`} className="text-ink underline underline-offset-4">
                  {contact}
                </a>{" "}
                if you'd like us to help arrange dates.
              </>
            ) : (
              "Please get in touch with your host."
            )}
          </p>
        </Section>
      </div>
    </GuestShell>
  );
}
