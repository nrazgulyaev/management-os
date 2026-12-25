import { humanize } from "@/lib/display";
import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { Card, HandoffBadge } from "@/components/dashboard/primitives";
import { EmptyState } from "@/components/ui/empty-state";
import { DevelopmentShell } from "@/components/development/development-shell";
import { getDb } from "@/lib/db/client";
import { listTemplates } from "@/lib/messaging/queries";
import { archiveTemplateAction } from "@/lib/messaging/inbox-actions";
import { TemplateCreateForm } from "@/components/development/inbox/template-create-form";
import { PendingButton } from "@/components/admin/pending-button";

export const metadata: Metadata = { title: "Message templates · Inbox" };
export const dynamic = "force-dynamic";

export default async function TemplatesPage() {
  const db = getDb();
  if (!db) {
    return (
      <DevelopmentShell>
        <div className="page-header">
          <div className="left">
            <h1>Templates</h1>
          </div>
        </div>
        <EmptyState
          title="Database not configured"
          description="The database is not connected yet."
        />
      </DevelopmentShell>
    );
  }
  const templates = await listTemplates({ activeOnly: false });

  return (
    <DevelopmentShell>
      <div className="page-header">
        <div className="left">
          <div className="crumb">
            <Link href="/development-os">Development OS</Link> /{" "}
            <Link href="/development-os/inbox">Inbox</Link> /{" "}
            <span>Templates</span>
          </div>
          <h1>Message templates</h1>
          <div className="page-header-meta">
            <span>
              {templates.length} template{templates.length === 1 ? "" : "s"}
            </span>
          </div>
          <p className="text-[13px] text-ink-3 mt-2 max-w-[680px]">
            Reusable per-channel content blocks. Render via {"{{variable}}"}{" "}
            substitution. WhatsApp templates require Meta approval before they
            can be sent — pending status is reflected here once the template
            registers with Meta.
          </p>
        </div>
        <div className="actions">
          <Link href="/development-os/inbox" className="btn btn-secondary btn-sm">
            <ArrowLeft className="w-4 h-4" strokeWidth={1.75} />
            Inbox
          </Link>
        </div>
      </div>

      <div>
        <h2 className="section-title">Create template</h2>
        <p className="text-[13px] text-ink-3 mt-0 mb-2.5 max-w-[680px]">
          Channels separated by commas (whatsapp, telegram, instagram, facebook_messenger, email, sms), with the text for each channel. The code is saved in lower case.
        </p>
        <TemplateCreateForm />
      </div>

      <div>
        <h2 className="section-title">Existing templates</h2>
        {templates.length === 0 ? (
          <EmptyState
            title="No templates yet"
            description="Create your first template above. They show up here once active."
          />
        ) : (
          <Card padding="none" overflowHidden>
            <table className="data">
              <thead>
                <tr>
                  <th scope="col">Code</th>
                  <th scope="col">Name</th>
                  <th scope="col">Channels</th>
                  <th scope="col">Variables</th>
                  <th scope="col">Status</th>
                  <th scope="col" className="text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {templates.map((t) => {
                  const archiveBound = archiveTemplateAction.bind(null, t.id);
                  return (
                    <tr key={t.id}>
                      <td className="font-mono text-xs">{t.code}</td>
                      <td className="row-title">{t.name}</td>
                      <td className="text-xs">
                        {(t.supportedChannels as string[]).join(", ")}
                      </td>
                      <td className="text-xs">
                        {((t.variables as string[]) ?? []).join(", ") || "—"}
                      </td>
                      <td>
                        <HandoffBadge
                          tone={t.status === "active" ? "ok" : "soft"}
                        >
                          {humanize(t.status)}
                        </HandoffBadge>
                      </td>
                      <td className="text-right">
                        {t.status !== "archived" && (
                          <form action={archiveBound}>
                            <PendingButton
                              className="btn btn-secondary btn-sm"
                            >
                              Archive
                            </PendingButton>
                          </form>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </Card>
        )}
      </div>
    </DevelopmentShell>
  );
}
