import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { EmptyState } from "@/components/ui/empty-state";
import { DevelopmentShell } from "@/components/development/development-shell";
import { SheetViewer } from "@/components/development/drawings/sheet-viewer";
import { requireInternalUser } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { getSheetData } from "@/lib/development/server/drawings/markup-queries";
import { resolveRevisionImage } from "../_resolve-revision-image";

export const metadata: Metadata = { title: "Sheet markup · Development OS" };
export const dynamic = "force-dynamic";

export default async function SheetPage({
  params,
  searchParams,
}: {
  params: Promise<{ code: string }>;
  searchParams: Promise<{ rev?: string }>;
}) {
  const { code } = await params;
  const { rev } = await searchParams;
  const ctx = await requireInternalUser();
  const orgId = await requireOrgId();
  const data = await getSheetData(orgId, decodeURIComponent(code));
  if (!data) notFound();
  const { drawing, revisions, markups } = data;

  const ifc = revisions.find((r) => r.status === "issued_for_construction");
  const selected = revisions.find((r) => r.revisionLabel === rev) ?? ifc ?? revisions[0] ?? null;
  const image = selected ? await resolveRevisionImage(selected.documentId, orgId) : null;
  const base = `/development-os/drawings/${encodeURIComponent(drawing.code)}`;

  return (
    <DevelopmentShell>
      <div className="page-header">
        <div className="left">
          <div className="crumb">
            <Link href="/development-os">Development OS</Link> / <Link href="/development-os/drawings">Drawings</Link> /{" "}
            <Link href={base}>{drawing.code}</Link> / <span>Markup</span>
          </div>
          <h1>{drawing.title}</h1>
          <p className="text-[13px] text-ink-3 mt-2 max-w-[760px]">
            Pin comments and issues to the sheet, draw rectangles, clouds and arrows, and raise RFIs from a pin. Markups belong to a revision;
            open ones from earlier revisions show as grey ghosts.
          </p>
        </div>
        <div className="actions">
          <Link href={base} className="btn btn-secondary btn-sm">Back to drawing</Link>
        </div>
      </div>
      {!selected ? (
        <EmptyState title="No revision yet" description="Add a revision with an attached image or PDF to start marking it up." />
      ) : image?.url ? (
        <SheetViewer
          key={`${selected.id}:${image.isPdf ? "pdf" : "img"}`}
          imageUrl={image.url}
          isPdf={image.isPdf}
          drawingCode={drawing.code}
          revisions={revisions}
          currentRevisionId={selected.id}
          markups={markups}
          currentUserId={ctx.appUser?.id ?? null}
        />
      ) : (
        <EmptyState title="No sheet image available" description="This revision has no stored image file, or storage is not configured." />
      )}
    </DevelopmentShell>
  );
}
