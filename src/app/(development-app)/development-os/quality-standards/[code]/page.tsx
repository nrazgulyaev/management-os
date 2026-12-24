import { humanize } from "@/lib/display";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, CheckCircle, XCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, HandoffBadge } from "@/components/dashboard/primitives";
import { EmptyState } from "@/components/ui/empty-state";
import { DevelopmentShell } from "@/components/development/development-shell";
import { getDb } from "@/lib/db/client";
import {
  getQualityStandardByCode,
  getQualityStandardPhotos,
} from "@/lib/development/server/quality-standards/quality-standard-queries";
import { QualityStandardActions, ReferencePhotos } from "./_standard-actions";

export const metadata: Metadata = {
  title: "Quality standard · Development OS",
};
export const dynamic = "force-dynamic";

interface ToleranceSpec {
  dimension: string;
  tolerance: string;
  unit?: string;
}

export default async function QualityStandardDetailPage({
  params,
}: {
  params: Promise<{ code: string }>;
}) {
  const { code } = await params;
  const db = getDb();
  if (!db) {
    return (
      <DevelopmentShell>
        <div className="page-header">
          <div className="left">
            <h1>Quality standard</h1>
          </div>
        </div>
        <EmptyState title="Database not configured" description="The database is not connected yet." />
      </DevelopmentShell>
    );
  }
  const q = await getQualityStandardByCode(decodeURIComponent(code));
  if (!q) notFound();

  const tolerance = q.toleranceSpecification as ToleranceSpec | null;
  const photoMap = await getQualityStandardPhotos([
    ...q.referencePhotosAcceptable,
    ...q.referencePhotosUnacceptable,
  ]);
  const tiles = (ids: string[]) =>
    ids.flatMap((id) => {
      const p = photoMap.get(id);
      return p ? [p] : [];
    });
  const acceptable = tiles(q.referencePhotosAcceptable);
  const unacceptable = tiles(q.referencePhotosUnacceptable);

  return (
    <DevelopmentShell>
      <div className="page-header">
        <div className="left">
          <div className="crumb">
            <Link href="/development-os">Development OS</Link> /{" "}
            <Link href="/development-os/quality-standards">Quality standards</Link> /{" "}
            <span>{q.standardCode}</span>
          </div>
          <h1>
            {q.title}
            {!q.isActive && (
              <span className="ml-2 align-middle">
                <HandoffBadge tone="soft">Retired</HandoffBadge>
              </span>
            )}
          </h1>
          {q.description && (
            <p className="text-[13px] text-ink-3 mt-2 max-w-[680px]">
              {q.description}
            </p>
          )}
        </div>
        <div className="actions">
          <QualityStandardActions
            standard={{
              id: q.id,
              title: q.title,
              description: q.description,
              category: q.category,
              acceptanceCriteria: q.acceptanceCriteria,
              measurementMethod: q.measurementMethod,
              notes: q.notes,
              isActive: q.isActive,
            }}
          />
          <Button asChild variant="secondary">
            <Link href="/development-os/quality-standards">
              <ArrowLeft className="w-4 h-4" strokeWidth={1.75} />
              All standards
            </Link>
          </Button>
        </div>
      </div>

      <div>
        <h2 className="section-title">Acceptance</h2>
        <Card padding="default">
          <p className="text-sm whitespace-pre-wrap leading-relaxed">
            {q.acceptanceCriteria}
          </p>
          {q.measurementMethod && (
            <p className="text-xs text-ink-tertiary mt-3">
              Measurement method: {humanize(q.measurementMethod)}
            </p>
          )}
        </Card>
      </div>

      {tolerance && (
        <div>
          <h2 className="section-title">Tolerance</h2>
          <Card padding="default">
            <div className="rounded border border-line-soft p-3 text-sm grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <div className="text-[11px] uppercase tracking-wide text-ink-tertiary">
                  Dimension
                </div>
                <div className="font-medium">{tolerance.dimension}</div>
              </div>
              <div>
                <div className="text-[11px] uppercase tracking-wide text-ink-tertiary">
                  Tolerance
                </div>
                <div className="font-mono">{tolerance.tolerance}</div>
              </div>
              {tolerance.unit && (
                <div>
                  <div className="text-[11px] uppercase tracking-wide text-ink-tertiary">
                    Unit
                  </div>
                  <div className="font-mono">{tolerance.unit}</div>
                </div>
              )}
            </div>
          </Card>
        </div>
      )}

      {q.industryStandardsReference &&
        q.industryStandardsReference.length > 0 && (
          <div>
            <h2 className="section-title">References</h2>
            <Card padding="default">
              <ul className="flex flex-wrap gap-2">
                {q.industryStandardsReference.map((s, i) => (
                  <li key={i}>
                    <HandoffBadge tone="soft">{s}</HandoffBadge>
                  </li>
                ))}
              </ul>
            </Card>
          </div>
        )}

      <div>
        <h2 className="section-title">Photo refs</h2>
        <Card padding="default">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <div className="text-sm font-medium text-success flex items-center gap-1 mb-2">
                <CheckCircle className="w-4 h-4" />
                Acceptable ({acceptable.length})
              </div>
              <ReferencePhotos standardId={q.id} kind="acceptable" photos={acceptable} />
            </div>
            <div>
              <div className="text-sm font-medium text-danger flex items-center gap-1 mb-2">
                <XCircle className="w-4 h-4" />
                Unacceptable ({unacceptable.length})
              </div>
              <ReferencePhotos standardId={q.id} kind="unacceptable" photos={unacceptable} />
            </div>
          </div>
        </Card>
      </div>
    </DevelopmentShell>
  );
}
