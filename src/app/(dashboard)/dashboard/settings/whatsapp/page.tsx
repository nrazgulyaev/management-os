import type { Metadata } from "next";
import { and, eq } from "drizzle-orm";
import { WorkCard, WorkEmpty, WorkHead } from "@/components/dashboard/work-page";
import { ConnectWhatsapp, DisconnectWhatsapp, TryWhatsapp } from "@/components/settings/whatsapp-buttons";
import { requireOrgId } from "@/features/auth/require-org";
import { getDb } from "@/lib/db/client";
import { oauthConnections } from "@/lib/db/schema/bulk-import";
import { safeQuery } from "@/lib/development/safe-query";
import { linkOrigin } from "@/lib/platform-hosts";

export const metadata: Metadata = { title: "WhatsApp" };
export const dynamic = "force-dynamic";

/** The company's own Twilio account for WhatsApp messages. */
export default async function WhatsappSettingsPage() {
  const db = getDb();
  const orgId = db ? await requireOrgId() : null;
  const saved =
    db && orgId
      ? await safeQuery(
          "settings-whatsapp.connection",
          db
            .select({ id: oauthConnections.id })
            .from(oauthConnections)
            .where(
              and(
                eq(oauthConnections.organizationId, orgId),
                eq(oauthConnections.provider, "twilio_whatsapp"),
                eq(oauthConnections.isActive, true),
              ),
            )
            .limit(1),
          [] as Array<{ id: string }>,
        )
      : [];
  const connected = saved.length > 0;

  return (
    <div className="work">
      <WorkHead crumb={{ href: "/dashboard/settings/integrations", label: "Integrations" }} title="WhatsApp" lead="Your company's own number. Messages to guests and owners go from it, and answers come to the inbox." />
      {connected ? (
        <>
          <WorkCard title="The number is connected">
            <div className="ask">
              <p className="case-text">Send a test to your own phone to be sure that it works.</p>
              <div className="chat-press">
                <DisconnectWhatsapp />
                <ConnectWhatsapp connected />
                <TryWhatsapp />
              </div>
            </div>
          </WorkCard>
          <WorkCard title="So that answers reach us">
            <p className="case-text">In Twilio, put this address where it asks what to do when a message comes in:</p>
            <p className="one-code" data-link="">
              {`${linkOrigin("management")}/api/webhooks/messaging/whatsapp`}
            </p>
          </WorkCard>
        </>
      ) : (
        <WorkEmpty photo="villa-courtyard" title="WhatsApp is not connected" actions={orgId && <ConnectWhatsapp connected={false} />}>
          You need an account in Twilio, the service that gives companies WhatsApp numbers. Until it is connected, nothing is sent or received.
        </WorkEmpty>
      )}
    </div>
  );
}
