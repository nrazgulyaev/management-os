import { getHoldTokenBranding } from "@/lib/branding/branding-queries";
import { GuestShell } from "@/components/layout/guest-shell";
import { Section } from "@/components/ui/section";
import { Badge } from "@/components/ui/badge";

export const metadata = { title: "Hold expired" };
export const dynamic = "force-dynamic";

export default async function HoldExpiredPage({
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
          <Badge tone="warning">Expired</Badge>
          <h1 className="text-display text-2xl md:text-3xl font-medium text-ink">
            Your hold has expired
          </h1>
          <p className="text-sm text-ink-secondary max-w-prose">
            Holds are valid for 15 minutes. Run a new search to start a fresh
            quote — pricing may have changed since.
          </p>
        </header>
        <Section eyebrow="What now" title="Next step">
          <p className="text-sm text-ink-secondary">
            {contact ? (
              <>
                Reach out to{" "}
                <a href={`mailto:${contact}`} className="text-ink underline underline-offset-4">
                  {contact}
                </a>{" "}
                if you'd like the team to hold dates for you manually.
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
