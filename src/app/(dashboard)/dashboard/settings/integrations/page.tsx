/**
 * Integrations command center.
 *
 * Stage 10.6.D.2 stood this page up as an env-presence status grid; #162
 * (settings-honest-connect) added the live per-org connect/test/disconnect
 * section. block10-integrations-hub DEEPENS it to the contract's "3 trust
 * tiers, dry-run with no false-green" bar:
 *
 *   - The catalog grid below no longer maps env-presence → green
 *     "Configured". Every platform integration now shows the REAL 3-tier
 *     trust badge (real / dry-run / ignored / error) resolved server-side
 *     via `resolvePlatformIntegrationTrust()` — Stripe capture + OTA push
 *     read "Dry-run" (simulated), email/messaging/AI read "Dry-run" when
 *     their *_DRY_RUN flag is set or keys are absent, and the KMS keystone
 *     reads "Error" when missing. No false green is possible.
 *   - Each card carries a REAL Test-connection probe (Anthropic / Resend /
 *     Twilio hit the upstream; the rest honestly report dry-run /
 *     not-configured) + an encryption-at-rest indicator.
 *   - A per-org messaging-credentials banner surfaces whether THIS org has
 *     saved (encrypted) WhatsApp creds driving the runtime.
 */

import { humanize } from "@/lib/display";
import type { Metadata } from "next";
import {
  Banknote,
  CreditCard,
  KeyRound,
  Mail,
  MessageSquare,
  Package,
  Plug,
  Smartphone,
  Sparkles,
  Workflow,
} from "lucide-react";
import { FigureStrip, StateDot, WorkCard, WorkHead } from "@/components/dashboard/work-page";
import {
  resolvePlatformIntegrationTrust,
  summarizePlatformTrust,
  type PlatformIntegrationKey,
} from "@/lib/integrations/platform-trust";
import { requireOrgId } from "@/features/auth/require-org";
import { loadOrgWhatsAppCredentials } from "@/lib/whatsapp/org-credentials";
import { isStayLinkKmsConfigured } from "@/lib/env";
import { getLastScheduledJobRunAt } from "@/features/jobs/runner";
import { ConnectedIntegrations } from "./_connected-integrations";
import { PlatformIntegrationCard } from "./_platform-integration-card";
import { getCurrentUserContext } from "@/features/auth/permissions";
import { getAccountSettings } from "@/features/channels/delivery-queries";
import { safeQuery } from "@/lib/development/safe-query";
import { ChannelAccountForm } from "./_channel-account";
import { baliTime } from "../../channels/_format";

export const metadata: Metadata = {
  title: "Integrations",
};
export const dynamic = "force-dynamic";

/** Display metadata per integration key — paired with the trust resolver. */
const CATALOG_META: Record<
  PlatformIntegrationKey,
  {
    name: string;
    description: string;
    icon: React.ReactNode;
    scope: "per-org" | "platform";
    configureHref?: string;
  }
> = {
  ai_anthropic: {
    name: "AI assistants",
    description:
      "Answers, drafts and photo checks. Each assistant can have its own key.",
    icon: <Sparkles className="w-6 h-6" />,
    scope: "per-org",
    configureHref: "/dashboard/settings/ai-agents",
  },
  resend_email: {
    name: "Email",
    description:
      "Statements, invitations and reminders by email, sent through Resend.",
    icon: <Mail className="w-6 h-6" />,
    scope: "platform",
    configureHref: "/dashboard/settings",
  },
  twilio_messaging: {
    name: "WhatsApp",
    description:
      "Messages from your WhatsApp Business number, with Twilio as a backup.",
    icon: <MessageSquare className="w-6 h-6" />,
    scope: "per-org",
    configureHref: "/development-os/settings/whatsapp",
  },
  twilio_sms: {
    name: "SMS",
    description: "Text messages for guests and staff when WhatsApp is not an option.",
    icon: <Smartphone className="w-6 h-6" />,
    scope: "platform",
  },
  stripe_billing: {
    name: "Card payments",
    description:
      "Taking cards online. Until launch, payments are marked as paid by hand.",
    icon: <CreditCard className="w-6 h-6" />,
    scope: "platform",
    configureHref: "/dashboard/payments/providers",
  },
  ota_push: {
    name: "Booking platforms",
    description:
      "Dates and prices to Booking.com, Airbnb and Agoda.",
    icon: <Plug className="w-6 h-6" />,
    scope: "per-org",
    configureHref: "/development-os/channels",
  },
  document_storage: {
    name: "Files",
    description: "Photos and documents.",
    icon: <Package className="w-6 h-6" />,
    scope: "platform",
    configureHref: "/dashboard/system/storage",
  },
  supabase_auth: {
    name: "Sign-in",
    description: "Email and password, password reset and two-step sign-in.",
    icon: <KeyRound className="w-6 h-6" />,
    scope: "platform",
  },
  cron_jobs: {
    name: "Background work",
    description:
      "Daily reports, reminders and calendar checks that run by themselves.",
    icon: <Workflow className="w-6 h-6" />,
    scope: "platform",
    configureHref: "/dashboard/jobs",
  },
  credential_kms: {
    name: "Key protection",
    description:
      "Encrypts the keys and passwords of every connected account.",
    icon: <Banknote className="w-6 h-6" />,
    scope: "platform",
  },
};

export default async function IntegrationsHubPage() {
  const trust = resolvePlatformIntegrationTrust({
    lastCronRunAt: await getLastScheduledJobRunAt().catch(() => undefined),
  });
  const counts = summarizePlatformTrust(trust);

  // Per-org messaging credentials — surface whether THIS org has saved
  // (encrypted) WhatsApp creds driving the runtime, plus the platform KMS
  // health that protects them.
  const kmsReady = isStayLinkKmsConfigured();
  let orgMessagingConnected = false;
  let messagingFromNumber: string | null = null;
  try {
    const orgId = await requireOrgId();
    const creds = await loadOrgWhatsAppCredentials(orgId);
    orgMessagingConnected = Boolean(creds);
    messagingFromNumber = creds?.fromNumber ?? null;
  } catch {
    // Anonymous / pre-auth render — leave defaults.
  }

  const { roles } = await getCurrentUserContext();
  const channelAdmin = roles.some((r) => r === "super_admin" || r === "director");
  const channelAccount = channelAdmin ? await safeQuery("settings.channel-account", getAccountSettings(), null) : null;

  const platformName = channelAccount ? (humanize(channelAccount.provider) ?? "Channex") : "Channex";

  return (
    <div className="work">
      <WorkHead crumb={{ href: "/dashboard/settings", label: "Settings" }} title="Integrations" lead="Outside services the system works with, and whether each one really works." />

      <FigureStrip
        lead={{ label: "Working now", value: `${counts.real} of ${trust.length}`, share: trust.length > 0 ? counts.real / trust.length : 0, sub: "outside services" }}
        rest={[
          { label: "Not sending yet", value: counts.dryRun, sub: "nothing leaves the system" },
          { label: "Broken", value: counts.error, sub: counts.error > 0 ? "look at them below" : "none", tone: counts.error > 0 ? "danger" : undefined },
          {
            label: "WhatsApp",
            value: orgMessagingConnected ? "Your number" : "Shared",
            sub: orgMessagingConnected ? (messagingFromNumber ?? "connected") : "your own number is not connected",
          },
        ]}
      />

      {!kmsReady && (
        <WorkCard title="Keys are not protected">
          <p className="case-text text-danger" role="alert">
            The encryption key is not set. Ask your administrator to set it before you connect any account.
          </p>
        </WorkCard>
      )}

      {channelAdmin && (
        <WorkCard
          id="channel-connection"
          title="Direct connection to booking platforms"
          aside={
            channelAccount && (
              <StateDot tone={!channelAccount.connected ? "quiet" : channelAccount.status === "active" ? "ok" : "danger"}>
                {!channelAccount.connected ? "Not connected" : channelAccount.status === "active" ? "Connected" : "Not working"}
              </StateDot>
            )
          }
        >
          {!channelAccount ? (
            <p role="alert" className="text-danger">
              The connection could not be read. Reload the page.
            </p>
          ) : (
            <div className="ch-screen">
              <p className="case-text">
                Airbnb, Booking.com and others are reached through {platformName}. Your company needs its own account there. The key is stored encrypted and is never shown again.
              </p>
              {channelAccount.connected && (
                <dl className="case-facts">
                  {channelAccount.status !== "active" && channelAccount.lastError && (
                    <div>
                      <dt>What went wrong</dt>
                      <dd>{channelAccount.lastError}</dd>
                    </div>
                  )}
                  <div>
                    <dt>Works with</dt>
                    <dd>{channelAccount.environment === "production" ? "Real platforms" : "Test platforms"}</dd>
                  </div>
                  <div>
                    <dt>Bookings last read</dt>
                    <dd>{baliTime(channelAccount.lastFeedAt)}</dd>
                  </div>
                  <div>
                    <dt>New bookings</dt>
                    <dd>{channelAccount.instantSignals ? "Arrive at once" : "Read every 15 minutes"}</dd>
                  </div>
                </dl>
              )}
              <ChannelAccountForm account={channelAccount} />
            </div>
          )}
        </WorkCard>
      )}

      <ConnectedIntegrations />

      <WorkCard title="Services" count={trust.length}>
        <ul className="stays services">
          {trust.map((t) => {
            const meta = CATALOG_META[t.key];
            return (
              <PlatformIntegrationCard
                key={t.key}
                integrationKey={t.key}
                name={meta.name}
                description={meta.description}
                icon={meta.icon}
                scope={meta.scope}
                tier={t.tier}
                reason={t.reason}
                hasProbe={t.probe !== "none"}
                encryptedAtRest={t.encryptedAtRest}
                simulated={t.simulated}
                configureHref={meta.configureHref}
              />
            );
          })}
        </ul>
      </WorkCard>
    </div>
  );
}
