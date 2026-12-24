import { humanize, showMoment } from "@/lib/display";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { Card } from "@/components/dashboard/primitives";
import { EmptyState } from "@/components/ui/empty-state";
import { DevelopmentShell } from "@/components/development/development-shell";
import { getDb } from "@/lib/db/client";
import { getWhatsappMessage } from "@/lib/development/server/whatsapp-actions";
import { notFoundUnlessUuid } from "@/lib/route-params";

export const metadata: Metadata = {
  title: "WhatsApp message · Development OS",
};
export const dynamic = "force-dynamic";

export default async function WhatsappMessageDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  notFoundUnlessUuid(id);
  const db = getDb();
  if (!db) {
    return (
      <DevelopmentShell>
        <div className="page-header">
          <div className="left">
            <h1>WhatsApp message</h1>
          </div>
        </div>
        <EmptyState title="Database not configured" description="The database is not connected yet." />
      </DevelopmentShell>
    );
  }
  const msg = await getWhatsappMessage(id);
  if (!msg) notFound();

  return (
    <DevelopmentShell>
      <div className="page-header">
        <div className="left">
          <div className="crumb">
            <Link href="/development-os">Development OS</Link> /{" "}
            <Link href="/development-os/whatsapp">WhatsApp</Link> /{" "}
            <span>{id.slice(0, 8)}</span>
          </div>
          <h1>{msg.templateName ?? "WhatsApp message"}</h1>
          {msg.aiIntent && (
            <p className="text-[13px] text-ink-3 mt-2 max-w-[680px]">
              {`AI intent: ${msg.aiIntent} (confidence ${msg.aiIntentConfidence ?? "?"})`}
            </p>
          )}
        </div>
        <div className="actions">
          <Link
            href="/development-os/whatsapp"
            className="btn btn-secondary btn-sm"
          >
            <ArrowLeft className="w-4 h-4" strokeWidth={1.75} />
            All messages
          </Link>
        </div>
      </div>

      <div className="mb-[18px]">
        <Card padding="default">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-sm">
            <Field label="Provider" value={humanize(msg.provider)} />
            <Field label="External SID" value={msg.externalMessageSid ?? "—"} />
            <Field label="From" value={msg.fromPhone} />
            <Field label="To" value={msg.toPhone} />
            <Field label="Type" value={humanize(msg.messageType)} />
            <Field label="Status" value={humanize(msg.status)} />
            <Field
              label="Occurred at"
              value={showMoment(msg.occurredAt)}
            />
            <Field
              label="Status updated"
              value={showMoment(msg.statusUpdatedAt)}
            />
            {msg.failureReason && (
              <Field label="Failure reason" value={humanize(msg.failureReason)} />
            )}
          </div>
        </Card>
      </div>

      {msg.body && (
        <div className="mb-[18px]">
          <h2 className="section-title">Body</h2>
          <Card padding="default">
            <div className="whitespace-pre-wrap text-sm">{msg.body}</div>
          </Card>
        </div>
      )}

      {msg.voiceTranscript && (
        <div className="mb-[18px]">
          <h2 className="section-title">Voice</h2>
          <Card padding="default">
            <p className="whitespace-pre-wrap text-sm">{msg.voiceTranscript}</p>
            <p className="text-[11px] text-ink-tertiary mt-2">
              Language: {msg.voiceTranscriptLanguage ?? "?"}
              {msg.voiceTranscribedAt
                ? ` · Transcribed ${showMoment(msg.voiceTranscribedAt)}`
                : ""}
            </p>
          </Card>
        </div>
      )}

      {msg.mediaUrls && msg.mediaUrls.length > 0 && (
        <div className="mb-[18px]">
          <h2 className="section-title">Media</h2>
          <Card padding="default">
            <ul className="space-y-1 text-xs">
              {msg.mediaUrls.map((u, i) => (
                <li key={i}>
                  <a
                    href={u}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-info hover:underline break-all"
                  >
                    {u}
                  </a>
                </li>
              ))}
            </ul>
          </Card>
        </div>
      )}

      {msg.templateName && (
        <div className="mb-[18px]">
          <h2 className="section-title">Template</h2>
          <Card padding="default">
            {msg.templateVariables != null && (
              <pre className="text-xs bg-muted/30 p-3 rounded overflow-x-auto whitespace-pre-wrap break-all">
                {JSON.stringify(msg.templateVariables, null, 2)}
              </pre>
            )}
          </Card>
        </div>
      )}

      {(msg.createdSiteReportId || msg.createdInvestorQaId || msg.deliveryLogId) && (
        <div className="mb-[18px]">
          <h2 className="section-title">Linked</h2>
          <Card padding="default">
            <ul className="text-sm space-y-1">
              {msg.createdSiteReportId && (
                <li>
                  <Link
                    href={`/development-os/site-reports/${msg.createdSiteReportId}`}
                    className="text-info hover:underline"
                  >
                    Site report draft → {msg.createdSiteReportId}
                  </Link>
                </li>
              )}
              {msg.createdInvestorQaId && (
                <li>
                  <span className="text-ink-secondary">
                    Investor Q&amp;A draft → {msg.createdInvestorQaId}
                  </span>
                </li>
              )}
              {msg.deliveryLogId && (
                <li>
                  <span className="text-ink-secondary">
                    Notification delivery log → {msg.deliveryLogId}
                  </span>
                </li>
              )}
            </ul>
          </Card>
        </div>
      )}

      {msg.webhookRawPayload != null && (
        <div className="mb-[18px]">
          <h2 className="section-title">Audit</h2>
          <Card padding="default">
            <pre className="text-xs bg-muted/30 p-3 rounded overflow-x-auto whitespace-pre-wrap break-all">
              {JSON.stringify(msg.webhookRawPayload, null, 2)}
            </pre>
            <p className="text-[11px] text-ink-tertiary mt-2">
              Signature verified:{" "}
              {msg.webhookSignatureVerified === true
                ? "yes"
                : msg.webhookSignatureVerified === false
                  ? "no"
                  : "n/a"}
            </p>
          </Card>
        </div>
      )}
    </DevelopmentShell>
  );
}

function Field({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <div className="text-[11px] uppercase tracking-wide text-ink-tertiary">
        {label}
      </div>
      <div className="text-sm font-mono break-all mt-0.5">{value}</div>
    </div>
  );
}
