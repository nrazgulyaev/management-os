import { humanize } from "@/lib/display";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { HandoffBadge, Card } from "@/components/dashboard/primitives";
import { DevelopmentShell } from "@/components/development/development-shell";
import {
  getContentByCode,
  listContentVariants,
} from "@/lib/development/server/content/content-queries";
import { getCurrentAppUser } from "@/features/auth/current-user";
import { ContentStatusControl } from "../_status-control";
import { AddVariantForm } from "./_add-variant-form";

export const metadata: Metadata = { title: "Content piece · Marketing" };
export const dynamic = "force-dynamic";

export default async function ContentPieceDetailPage({
  params,
}: {
  params: Promise<{ code: string }>;
}) {
  const { code } = await params;
  const [piece, me] = await Promise.all([
    getContentByCode(code),
    getCurrentAppUser().catch(() => null),
  ]);
  if (!piece) notFound();
  const variants = await listContentVariants(piece.id);
  return (
    <DevelopmentShell>
      <div className="page-header">
        <div className="left">
          <div className="crumb">
            <Link href="/development-os">Development OS</Link> /{" "}
            <span>Marketing</span> /{" "}
            <Link href="/development-os/marketing/content">Content</Link> /{" "}
            <span>{piece.contentCode}</span>
          </div>
          <h1>{piece.title}</h1>
          <p className="text-[13px] text-ink-3 mt-2 max-w-[680px]">
            {humanize(piece.contentType)}
          </p>
        </div>
        <div className="actions">
          <Link
            href="/development-os/marketing/content"
            className="btn btn-secondary btn-sm"
          >
            <ArrowLeft className="w-4 h-4" strokeWidth={1.75} />
            Back
          </Link>
        </div>
      </div>
      <div>
        <h2 className="section-title">Status</h2>
        <Card padding="default">
          <div className="flex flex-col gap-2">
            <HandoffBadge tone="info">{humanize(piece.status)}</HandoffBadge>
            {me?.id ? (
              <ContentStatusControl
                contentCode={piece.contentCode}
                status={piece.status}
                userId={me.id}
              />
            ) : (
              <p className="text-xs text-ink-tertiary">
                Sign in as an internal user to move this piece through the
                pipeline.
              </p>
            )}
          </div>
        </Card>
      </div>
      <div className="mt-[18px]">
        <h2 className="section-title">Brief</h2>
        <Card padding="default">
          <p className="text-sm whitespace-pre-wrap leading-relaxed">{piece.contentBrief}</p>
        </Card>
      </div>
      {piece.caption && (
        <div className="mt-[18px]">
          <h2 className="section-title">Caption</h2>
          <Card padding="default">
            <p className="text-sm whitespace-pre-wrap leading-relaxed">{piece.caption}</p>
          </Card>
        </div>
      )}
      {piece.hashtags && piece.hashtags.length > 0 && (
        <div className="mt-[18px]">
          <h2 className="section-title">Hashtags</h2>
          <Card padding="default">
            <p className="text-sm font-mono">
              {piece.hashtags.map((h) => `#${h}`).join(" ")}
            </p>
          </Card>
        </div>
      )}
      <div className="mt-[18px]">
        <h2 className="section-title">{`${variants.length} variants`}</h2>
        <Card padding="default">
          {variants.length === 0 ? (
            <p className="text-sm text-ink-tertiary mb-3">No variants yet.</p>
          ) : (
            <ul className="text-sm space-y-2 mb-3">
              {variants.map((v) => (
                <li key={v.id} className="border-b border-line-soft pb-1">
                  <span className="font-medium">{v.variantLabel}</span>{" "}
                  <HandoffBadge tone="soft">{humanize(v.variantType)}</HandoffBadge>{" "}
                  <HandoffBadge tone="info">{humanize(v.variantStatus)}</HandoffBadge>
                </li>
              ))}
            </ul>
          )}
          <AddVariantForm parentContentCode={piece.contentCode} />
        </Card>
      </div>
    </DevelopmentShell>
  );
}
