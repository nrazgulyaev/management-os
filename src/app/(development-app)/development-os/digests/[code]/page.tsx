import { humanize, showDate } from "@/lib/display";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { Card, HandoffBadge } from "@/components/dashboard/primitives";
import { DevelopmentShell } from "@/components/development/development-shell";
import { getDigestByCode } from "@/lib/development/server/executive-digest/digest-queries";
import { getInvestors } from "@/lib/development/server/investors";
import {
  DigestActionBar,
  DigestSectionEditor,
  type DigestRecipientOption,
} from "./_digest-controls";

export const metadata: Metadata = { title: "Digest · Development OS" };
export const dynamic = "force-dynamic";

export default async function DigestDetailPage({
  params,
}: {
  params: Promise<{ code: string }>;
}) {
  const { code } = await params;
  const d = await getDigestByCode(code);
  if (!d) notFound();

  // Editable while still a draft. Distribution recipients = the org's
  // active investors (the audience for an executive digest).
  const editable = d.status === "draft";
  const investors = await getInvestors({ status: "active" }).catch(() => []);
  const recipientOptions: DigestRecipientOption[] = investors.map((i) => ({
    recipientType: "investor",
    recipientId: i.id,
    label: `${i.legalName} (${i.investorCode})`,
  }));

  return (
    <DevelopmentShell>
      <div className="page-header">
        <div className="left">
          <div className="crumb">
            <Link href="/development-os">Development OS</Link> /{" "}
            <Link href="/development-os/digests">Digests</Link> /{" "}
            <span>{d.digestCode}</span>
          </div>
          <h1>{d.periodLabel}</h1>
          <p className="text-[13px] text-ink-3 mt-2 max-w-[680px]">
            {`${humanize(d.digestType)} · ${showDate(d.periodStart)} → ${showDate(d.periodEnd)}`}
          </p>
        </div>
        <div className="actions">
          <Link
            href="/development-os/digests"
            className="btn btn-secondary btn-sm"
          >
            <ArrowLeft className="w-4 h-4" strokeWidth={1.75} />
            Back to digests
          </Link>
        </div>
      </div>

      <div>
        <h2 className="section-title">Status</h2>
        <Card padding="default">
          <div className="flex gap-2">
            <HandoffBadge tone="info">status: {humanize(d.status)}</HandoffBadge>
            {d.aiGenerated && <HandoffBadge tone="soft">AI: {d.aiModel}</HandoffBadge>}
          </div>
        </Card>
      </div>

      <div>
        <h2 className="section-title">Actions</h2>
        <Card padding="default">
          <DigestActionBar
            code={d.digestCode}
            status={d.status}
            recipientOptions={recipientOptions}
          />
        </Card>
      </div>

      <div>
        <h2 className="section-title">Executive summary</h2>
        <Card padding="default">
          <DigestSectionEditor
            code={d.digestCode}
            section="executiveSummary"
            initialContent={d.executiveSummary}
            editable={editable}
          />
        </Card>
      </div>

      <div>
        <h2 className="section-title">Cash position</h2>
        <Card padding="default">
          <DigestSectionEditor
            code={d.digestCode}
            section="cashPosition"
            initialContent={d.cashPositionSection}
            editable={editable}
          />
        </Card>
      </div>

      <div>
        <h2 className="section-title">Project progress</h2>
        <Card padding="default">
          <DigestSectionEditor
            code={d.digestCode}
            section="projectProgress"
            initialContent={d.projectProgressSection}
            editable={editable}
          />
        </Card>
      </div>

      <div>
        <h2 className="section-title">Sales</h2>
        <Card padding="default">
          <DigestSectionEditor
            code={d.digestCode}
            section="sales"
            initialContent={d.salesSection}
            editable={editable}
          />
        </Card>
      </div>

      <div>
        <h2 className="section-title">Investor</h2>
        <Card padding="default">
          <DigestSectionEditor
            code={d.digestCode}
            section="investor"
            initialContent={d.investorSection}
            editable={editable}
          />
        </Card>
      </div>

      <div>
        <h2 className="section-title">Operations</h2>
        <Card padding="default">
          <DigestSectionEditor
            code={d.digestCode}
            section="operations"
            initialContent={d.operationsSection}
            editable={editable}
          />
        </Card>
      </div>

      <div>
        <h2 className="section-title">Risks</h2>
        <Card padding="default">
          <DigestSectionEditor
            code={d.digestCode}
            section="risks"
            initialContent={d.risksSection}
            editable={editable}
          />
        </Card>
      </div>

      {d.keyWins.length > 0 && (
        <div>
          <h2 className="section-title">Key wins</h2>
          <Card padding="default">
            <ul className="list-disc pl-5 text-sm">
              {d.keyWins.map((k, i) => (
                <li key={i}>{k}</li>
              ))}
            </ul>
          </Card>
        </div>
      )}

      {d.keyConcerns.length > 0 && (
        <div>
          <h2 className="section-title">Key concerns</h2>
          <Card padding="default">
            <ul className="list-disc pl-5 text-sm">
              {d.keyConcerns.map((k, i) => (
                <li key={i}>{k}</li>
              ))}
            </ul>
          </Card>
        </div>
      )}

      {d.recommendedActions.length > 0 && (
        <div>
          <h2 className="section-title">Recommended actions</h2>
          <Card padding="default">
            <ul className="list-disc pl-5 text-sm">
              {d.recommendedActions.map((k, i) => (
                <li key={i}>{k}</li>
              ))}
            </ul>
          </Card>
        </div>
      )}
    </DevelopmentShell>
  );
}
