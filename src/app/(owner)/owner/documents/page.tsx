import Link from "next/link";
import { redirect } from "next/navigation";
import { getCurrentOwnerContext } from "@/features/owner-portal/owner-context";
import { getOwnerDocuments, type OwnerDocument } from "@/features/owner-portal/get-documents";
import { StateDot, WorkCard, WorkEmpty } from "@/components/dashboard/work-page";
import { agreementsForOwner } from "@/features/owner-agreements/queries";
import { showDate } from "@/lib/display";
import { SectionHeading } from "@/components/dashboard/primitives";
import { DocGroup } from "@/components/owner-portal/doc-group";
import { DocRow } from "@/components/owner-portal/doc-row";

/**
 * Sprint OWNER-PORTAL · redesign owner-06 — Documents.
 *
 * Visual port of cc-handoff-bundle/cabinets/owner-p1/06-documents.html.
 * Wires the Phase 2.3 owner-06 primitives (DocGroup / DocRow) to the
 * `getOwnerDocuments` aggregate, which buckets owner-visible `documents`
 * rows into the 4 cabinet sections (Agreements / Tax / Statements /
 * Property & insurance). Download links route through the per-row
 * `fileUrl` (/api/documents/[id]/download).
 */

export const metadata = { title: "Documents" };
export const dynamic = "force-dynamic";

function subFor(d: OwnerDocument): string | undefined {
  if (d.sub) return d.sub;
  if (d.status === "expired" && d.expiresAt) return `Expired ${d.expiresAt}`;
  if (d.signedAt) return `Signed ${d.signedAt}`;
  if (d.expiresAt) return `Valid to ${d.expiresAt}`;
  return undefined;
}

export default async function OwnerDocumentsPage() {
  const owner = await getCurrentOwnerContext();
  if (!owner) redirect("/dashboard");

  const [{ groups }, agreements] = await Promise.all([getOwnerDocuments(owner.ownerId), agreementsForOwner(owner.ownerId)]);
  const totalDocs = groups.reduce((n, g) => n + g.documents.length, 0);

  return (
    <div className="flex flex-col gap-6">
      <SectionHeading
        title="Documents"
        subtitle={
          <span className="owner-narr block mt-0 max-w-[640px]">
            {totalDocs === 0
              ? "Agreements, tax papers and certificates for your villas."
              : `${totalDocs} ${totalDocs === 1 ? "document" : "documents"} ready to download.`}
          </span>
        }
      />

      {agreements.length > 0 && (
        <WorkCard title={agreements.length === 1 ? "Your agreement" : "Your agreements"}>
          <ul className="my-stays agr-list">
            {agreements.map(({ row, state, terms }) => (
              <li key={row.id}>
                <div>
                  <Link href={`/owner/agreements/${row.id}`}>Management agreement {row.number}</Link>
                  <span>
                    {terms.villas.map((v) => v.name ?? v.code).join(", ")}, from {showDate(row.startsOn)}
                  </span>
                </div>
                <StateDot tone={state === "sent" ? "warn" : state === "ended" ? "quiet" : "ok"}>
                  {state === "sent" ? "Please confirm" : state === "ended" ? "Ended" : state === "upcoming" ? "Confirmed" : "In force"}
                </StateDot>
              </li>
            ))}
          </ul>
        </WorkCard>
      )}

      {totalDocs === 0 ? (
        agreements.length === 0 && (
          <WorkEmpty title="No documents yet" actions={<Link href="/owner/statements" className="btn btn-primary">Open statements</Link>}>
            Your agreement, tax papers and insurance certificates appear here when the team shares them. Statements have their own page.
          </WorkEmpty>
        )
      ) : (
        <>
          {groups.map((g) => (
            <DocGroup key={g.key} title={g.title} helper={g.helper}>
              {g.documents.length === 0 ? (
                <p className="dr-sub px-1 py-2.5">Nothing on file yet.</p>
              ) : (
                g.documents.map((d) => (
                  <DocRow
                    key={d.id}
                    name={d.name}
                    sub={subFor(d)}
                    kind={d.kind}
                    status={d.status}
                    when={d.when}
                    fileUrl={d.fileUrl}
                  />
                ))
              )}
            </DocGroup>
          ))}

          <p className="text-[12px] text-ink-tertiary">
            Looking for a monthly statement?{" "}
            <Link href="/owner/statements" className="text-terra hover:underline">
              Open statements
            </Link>
          </p>
        </>
      )}
    </div>
  );
}
