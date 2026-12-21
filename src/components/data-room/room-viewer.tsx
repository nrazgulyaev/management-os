import type { ResolvedGrant, RoomDocView } from "@/lib/development/server/data-room/data-room-access";
import { formatDate } from "@/lib/utils";

/** Server component: folder-grouped document list with open / download links (signed per click). */
export function RoomViewer({ grant, documents, docHref }: { grant: ResolvedGrant; documents: RoomDocView[]; docHref: (docId: string, action: "open" | "download") => string }) {
  const groups = new Map<string, RoomDocView[]>();
  for (const x of documents) {
    const k = x.folderName ?? "Documents";
    groups.set(k, [...(groups.get(k) ?? []), x]);
  }
  const who = grant.ndaSignedName ?? grant.viewerLabel;
  return (
    <div className="flex flex-col gap-5">
      {grant.room.watermark ? (
        <p className="text-[12px] text-ink-3">
          Viewing as <strong className="text-ink-2">{who}</strong> - {formatDate(new Date(), "short")}. Every open and download is logged
          {grant.expiresAt ? `. Access ends ${formatDate(grant.expiresAt, "short")}` : ""}. Downloaded files carry your name in the filename.
        </p>
      ) : null}
      {documents.length === 0 ? <div className="card p-6 text-[13px] text-ink-3">No documents have been added to this data room yet.</div> : null}
      {[...groups.entries()].map(([folder, docs]) => (
        <section key={folder} className="card p-0 overflow-x-auto">
          <div className="px-4 py-3 border-b border-line-soft text-[13px] font-medium text-ink">{folder}</div>
          <table className="data w-full text-[13px]">
            <tbody>
              {docs.map((x) => (
                <tr key={x.linkId}>
                  <td className="row-title">{x.title}</td>
                  <td className="text-ink-3">{x.sizeBytes ? `${Math.max(1, Math.round(x.sizeBytes / 1024))} KB` : ""}</td>
                  <td className="text-right whitespace-nowrap">
                    <a className="underline mr-4" href={docHref(x.documentId, "open")} target="_blank" rel="noopener noreferrer">Open</a>
                    <a className="underline" href={docHref(x.documentId, "download")}>Download</a>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      ))}
    </div>
  );
}
