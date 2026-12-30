import type { Metadata } from "next";
import Link from "next/link";
import { and, eq } from "drizzle-orm";
import { Card } from "@/components/dashboard/primitives";
import { WhatsappCredentialForm } from "@/components/settings/whatsapp-credential-form";
import { requireOrgId } from "@/features/auth/require-org";
import { getDb } from "@/lib/db/client";
import { oauthConnections } from "@/lib/db/schema/bulk-import";
import { safeQuery } from "@/lib/development/safe-query";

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
    <>
      <div className="page-header">
        <div className="left">
          <div className="crumb">
            <Link href="/dashboard/settings">Settings</Link> /{" "}
            <Link href="/dashboard/settings/integrations">Integrations</Link> / <span>WhatsApp</span>
          </div>
          <h1>WhatsApp</h1>
          <p className="text-[13px] text-ink-3 mt-2 max-w-[680px]">
            Your Twilio account sends and receives this company&apos;s WhatsApp messages. The details
            are stored encrypted.
          </p>
        </div>
      </div>
      {orgId ? (
        <Card padding="default">
          <p className="text-sm text-ink-2 mb-4">
            {connected ? (
              <>
                <strong>Connected.</strong> In Twilio, set the address for incoming messages to{" "}
                <code className="font-mono text-xs">/api/webhooks/messaging/whatsapp</code>.
              </>
            ) : (
              <>
                <strong>Not connected.</strong> Nothing is sent or received until you save the details
                below.
              </>
            )}
          </p>
          <WhatsappCredentialForm organizationId={orgId} hasExistingConnection={connected} />
        </Card>
      ) : (
        <Card padding="default">
          <p className="text-sm text-ink-3">The database is not connected yet.</p>
        </Card>
      )}
    </>
  );
}
