import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { HandoffBadge } from "@/components/dashboard/primitives";
import { DevelopmentShell } from "@/components/development/development-shell";
import { UpdateEditor } from "@/components/development/investor-updates/updates-client";
import { requireOrgId } from "@/features/auth/require-org";
import { isAiConfigured, isAiDryRun } from "@/lib/env";
import { getUpdate, listRecipients } from "@/lib/development/server/investor-updates/updates";
import { STATUS_LABEL, factsLines, type UpdateStatus } from "@/lib/development/investor-updates/update-pure";
import { formatDate } from "@/lib/utils";
import { notFoundUnlessUuid } from "@/lib/route-params";

export const metadata: Metadata = { title: "Investor update · Development OS" };
export const dynamic = "force-dynamic";

const TONE: Record<UpdateStatus, "soft" | "info" | "gold" | "ok"> = { draft: "soft", edited: "info", approved: "gold", sent: "ok" };
const EMAIL_LABEL: Record<string, string> = { sent: "Email sent", dry_run: "Email not sent (test mode)", failed: "Email failed", skipped_no_email: "No email address" };

export default async function InvestorUpdateDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  notFoundUnlessUuid(id);
  const orgId = await requireOrgId();
  const u = await getUpdate(orgId, id).catch(() => null);
  if (!u) notFound();
  const recipients = u.status === "sent" ? [] : await listRecipients(orgId, u.projectId).catch(() => []);
  const aiOn = isAiConfigured() && !isAiDryRun();
  const shown = u.sentSnapshot?.bodies ?? u.bodies;
  const facts = u.sentSnapshot?.facts ?? u.facts;

  return (
    <DevelopmentShell>
      <div className="page-header">
        <div className="left">
          <div className="crumb">
            <Link href="/development-os">Development OS</Link> / <Link href="/development-os/investor-updates">Investor updates</Link> / <span>{u.projectName}</span>
          </div>
          <h1>{u.projectName} — Q{u.quarter} {u.year}</h1>
          <div className="mt-2 flex flex-wrap items-center gap-2 text-[13px] text-ink-3">
            <HandoffBadge tone={TONE[u.status]}>{STATUS_LABEL[u.status]}</HandoffBadge>
            {u.approvedAt ? <span>Approved by {u.approvedByName ?? "a team member"}, {formatDate(u.approvedAt, "short")}</span> : null}
            {u.sentAt ? <span>Sent {formatDate(u.sentAt, "short")}{u.sentByName ? ` by ${u.sentByName}` : ""}</span> : null}
          </div>
        </div>
      </div>

      {u.status === "sent" ? (
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
          <section className="card p-4">
            <div className="label mb-2">What investors saw (frozen at send time)</div>
            {(["en", "ru", "id"] as const).map((l) => (
              <details key={l} className="mb-2" open={l === "en"}>
                <summary className="cursor-pointer text-[13px] font-medium">{shown[l].title}</summary>
                <pre className="mt-2 whitespace-pre-wrap text-[13px] text-ink-2 font-sans">{shown[l].body}</pre>
              </details>
            ))}
          </section>
          <FactsCard lines={factsLines(facts)} />
          <section className="card p-0 overflow-x-auto lg:col-span-2">
            <div className="p-4 label">Delivery</div>
            {u.deliveries.length === 0 ? (
              <div className="px-4 pb-4 text-[13px] text-ink-3">No deliveries recorded.</div>
            ) : (
              <table className="data w-full text-[13px]">
                <thead>
                  <tr><th className="text-left">Investor</th><th className="text-left">Language</th><th className="text-left">Email</th><th className="text-left">Opened in portal</th></tr>
                </thead>
                <tbody>
                  {u.deliveries.map((d) => (
                    <tr key={d.investorCode}>
                      <td className="row-title">{d.investorName}<div className="text-[11px] text-ink-3">{d.investorCode}</div></td>
                      <td>{d.language}</td>
                      <td>{EMAIL_LABEL[d.emailStatus] ?? d.emailStatus}{d.emailDetail ? <div className="text-[11px] text-ink-3">{d.emailDetail}</div> : null}</td>
                      <td>{d.readAt ? formatDate(d.readAt, "short") : "Not yet"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>
        </div>
      ) : (
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
          <section className="card p-4">
            <UpdateEditor
              id={u.id}
              status={u.status}
              initial={u.bodies}
              aiConfigured={aiOn}
              recipientCount={recipients.length}
              recipientsWithoutEmail={recipients.filter((r) => !r.email).length}
              draftLabel={u.draftMode === "ai_polish" ? "AI-polished draft" : aiOn ? "Template draft" : "Template draft (AI not configured)"}
            />
            {u.aiNote ? <p className="mt-2 text-[12px] text-ink-3">{u.aiNote}</p> : null}
          </section>
          <div className="flex flex-col gap-4">
            <FactsCard lines={factsLines(u.facts)} generatedAt={u.factsGeneratedAt} />
            <section className="card p-4 text-[13px]">
              <div className="label mb-2">Recipients ({recipients.length})</div>
              {recipients.length === 0 ? (
                <p className="text-ink-3">No investor has a commitment in this project yet.</p>
              ) : (
                <ul className="space-y-1">
                  {recipients.map((r) => (
                    <li key={r.id} className="flex justify-between gap-2">
                      <span>{r.name}</span>
                      <span className="text-ink-3">{r.lang.toUpperCase()} · {r.email ?? "no email"}</span>
                    </li>
                  ))}
                </ul>
              )}
              <p className="mt-2 text-[12px] text-ink-3">Each investor gets the language set in their profile.</p>
            </section>
          </div>
        </div>
      )}
    </DevelopmentShell>
  );
}

function FactsCard({ lines, generatedAt }: { lines: { label: string; value: string }[]; generatedAt?: string }) {
  return (
    <section className="card p-4 text-[13px]">
      <div className="label mb-1">Source facts</div>
      <p className="mb-2 text-[12px] text-ink-3">
        Every number in the text comes from this block{generatedAt ? ` (read ${formatDate(generatedAt, "short")})` : ""}. Use “Rebuild from data” to refresh it.
      </p>
      <dl className="space-y-1">
        {lines.map((l, i) => (
          <div key={i} className="flex justify-between gap-3 border-b border-line-soft py-1 last:border-0">
            <dt className="text-ink-3">{l.label}</dt>
            <dd className="text-right text-ink-2">{l.value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
