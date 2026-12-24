import { humanize, showDate } from "@/lib/display";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { Card, HandoffBadge } from "@/components/dashboard/primitives";
import { EmptyState } from "@/components/ui/empty-state";
import { DevelopmentShell } from "@/components/development/development-shell";
import { getDb } from "@/lib/db/client";
import { getPermit } from "@/lib/development/server/permits/permit-actions";
import { PermitStatusControl, PermitAttachDocument } from "./_controls";
import { notFoundUnlessUuid } from "@/lib/route-params";

export const metadata: Metadata = { title: "Permit · Development OS" };
export const dynamic = "force-dynamic";

const STATUS_TONE: Record<string, "info" | "ok" | "warn" | "danger" | "soft"> = {
  planned: "soft",
  preparing: "info",
  submitted: "info",
  under_review: "info",
  approved: "ok",
  rejected: "danger",
  expired: "warn",
  renewed: "ok",
  cancelled: "soft",
};

export default async function PermitDetailPage({
  params,
}: {
  params: Promise<{ slug: string; id: string }>;
}) {
  const { slug, id } = await params;
  notFoundUnlessUuid(id);
  const db = getDb();
  if (!db) {
    return (
      <DevelopmentShell>
        <div className="page-header">
          <div className="left">
            <h1>Permit</h1>
          </div>
        </div>
        <EmptyState title="Database not configured" description="The database is not connected yet." />
      </DevelopmentShell>
    );
  }
  const data = await getPermit(id);
  if (!data) notFound();
  const { permit: p, documents, linkableDocuments } = data;

  // Build a status timeline from the lifecycle dates.
  const timeline: Array<{ label: string; date: string | null }> = [
    { label: "Preparation started", date: p.preparationStartedAt },
    { label: "Submitted", date: p.submittedAt },
    { label: "Target approval", date: p.targetApprovalDate },
    { label: "Received", date: p.receivedAt },
    { label: "Expires", date: p.expiresAt },
  ];

  return (
    <DevelopmentShell>
      <div className="page-header">
        <div className="left">
          <div className="crumb">
            <Link href="/development-os">Development OS</Link> /{" "}
            <Link href={`/development-os/projects/${slug}/permits`}>Permits</Link> /{" "}
            <span>{p.permitLabel}</span>
          </div>
          <h1>{p.permitLabel}</h1>
          <p className="text-[13px] text-ink-3 mt-2 max-w-[680px]">
            {humanize(p.permitType)} · {humanize(p.status)}
          </p>
        </div>
        <div className="actions">
          <Link
            href={`/development-os/projects/${slug}/permits`}
            className="btn btn-secondary btn-sm"
          >
            <ArrowLeft className="w-4 h-4" strokeWidth={1.75} />
            All permits
          </Link>
        </div>
      </div>

      <div>
        <Card padding="default">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-sm">
            <div>
              <div className="text-[11px] uppercase tracking-wide text-ink-tertiary">
                Status
              </div>
              <HandoffBadge tone={STATUS_TONE[p.status] ?? "soft"}>{humanize(p.status)}</HandoffBadge>
            </div>
            <Field label="Number" value={p.permitNumber ?? "—"} mono />
            <Field label="Authority" value={p.issuingAuthority ?? "—"} />
            <Field
              label="Planned cost"
              value={
                p.plannedCostMinor != null
                  ? `${p.currency} ${(Number(p.plannedCostMinor) / 100).toFixed(2)}`
                  : "—"
              }
            />
            <Field
              label="Actual cost"
              value={
                p.actualCostMinor != null
                  ? `${p.currency} ${(Number(p.actualCostMinor) / 100).toFixed(2)}`
                  : "—"
              }
            />
            <Field label="Responsible" value={p.responsiblePerson ?? "—"} />
          </div>
        </Card>
      </div>

      <div>
        <h2 className="section-title">Transition status</h2>
        <Card padding="default">
          <PermitStatusControl
            permitId={p.id}
            slug={slug}
            currentStatus={p.status}
          />
        </Card>
      </div>

      <div>
        <h2 className="section-title">Next steps</h2>
        <Card padding="default">
          <ol className="border-l-2 border-line-soft ml-2 space-y-2">
            {timeline.map((t, i) => (
              <li key={i} className="ml-3">
                <div className="flex items-center gap-2">
                  <div
                    className={`w-2 h-2 rounded-full -ml-4 border-2 border-line-soft ${
                      t.date ? "bg-success" : "bg-muted"
                    }`}
                  />
                  <span className="text-sm">{t.label}</span>
                  {t.date && (
                    <span className="text-[11px] text-ink-tertiary">{showDate(t.date)}</span>
                  )}
                </div>
              </li>
            ))}
          </ol>
        </Card>
      </div>

      {p.notes && (
        <div>
          <h2 className="section-title">Notes</h2>
          <Card padding="default">
            <p className="text-sm whitespace-pre-wrap">{p.notes}</p>
          </Card>
        </div>
      )}

      {p.rejectionReason && (
        <div>
          <h2 className="section-title">Rejected</h2>
          <Card padding="default">
            <p className="text-sm text-danger whitespace-pre-wrap">
              {humanize(p.rejectionReason)}
            </p>
          </Card>
        </div>
      )}

      <div>
        <h2 className="section-title">Documents · {documents.length} attached</h2>
        <Card padding="default">
          {documents.length === 0 ? (
            <p className="text-sm text-ink-tertiary mb-3">
              No documents attached yet.
            </p>
          ) : (
            <ul className="text-xs space-y-1 mb-3">
              {documents.map((d) => (
                <li key={d.id} className="flex items-center gap-2">
                  <span className="text-ink-tertiary">
                    {(d.documentRole ?? "document").replace(/_/g, " ")}
                  </span>
                  <span className="text-ink-primary">{d.title}</span>
                  {d.hasFile ? (
                    <a
                      href={`/api/documents/${d.documentId}/download`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="underline"
                    >
                      Open
                    </a>
                  ) : (
                    <span className="text-ink-tertiary">(no file)</span>
                  )}
                </li>
              ))}
            </ul>
          )}
          <div className="border-t border-line-soft pt-3">
            <PermitAttachDocument
              permitId={p.id}
              slug={slug}
              linkableDocuments={linkableDocuments}
            />
          </div>
        </Card>
      </div>
    </DevelopmentShell>
  );
}

function Field({
  label,
  value,
  mono,
}: {
  label: string;
  value: string;
  mono?: boolean;
}) {
  return (
    <div>
      <div className="text-[11px] uppercase tracking-wide text-ink-tertiary">
        {label}
      </div>
      <div className={`mt-0.5 ${mono ? "font-mono text-xs" : "text-sm"}`}>
        {value}
      </div>
    </div>
  );
}
