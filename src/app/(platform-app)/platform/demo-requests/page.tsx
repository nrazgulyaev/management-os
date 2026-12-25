/**
 * os.arconique.com "Book a demo" / contact requests (migration 0205).
 * Super-admin gated by the (platform-app) layout; status writes re-check.
 */
import { humanize, showMoment } from "@/lib/display";
import type { Metadata } from "next";
import { SectionHeading, Card } from "@/components/dashboard/primitives";
import { EmptyState } from "@/components/ui/empty-state";
import { Table, THead, TBody, TR, TH, TD } from "@/components/ui/table";
import { safeQuery } from "@/lib/development/safe-query";
import { DEMO_REQUEST_STATUSES, listDemoRequests } from "@/lib/os-site/demo-requests";
import { setDemoRequestStatusAction } from "./actions";

export const metadata: Metadata = { title: "Demo requests · Platform Admin OS" };
export const dynamic = "force-dynamic";

const PRODUCT_LABEL: Record<string, string> = {
  management: "Management OS",
  development: "Development OS",
  bundle: "Bundle",
  not_sure: "Not sure",
};

export default async function DemoRequestsPage() {
  const rows = await safeQuery("listDemoRequests", listDemoRequests(), []);
  const fresh = rows.filter((r) => r.status === "new").length;

  return (
    <div className="flex flex-col gap-6">
      <SectionHeading
        eyebrow="os.arconique.com"
        title="Demo requests"
        subtitle={`Leads from the Book a demo and Contact forms · ${fresh} new`}
      />
      {rows.length === 0 ? (
        <EmptyState
          title="No requests yet"
          description="Submissions from os.arconique.com/demo and /contact appear here."
        />
      ) : (
        <Card style={{ padding: 0, overflow: "hidden" }}>
          <Table>
            <THead>
              <TR>
                <TH>Received</TH>
                <TH>Name · company</TH>
                <TH>Contact</TH>
                <TH>Interest</TH>
                <TH>Message</TH>
                <TH>Status</TH>
              </TR>
            </THead>
            <TBody>
              {rows.map((r) => (
                <TR key={r.id}>
                  <TD className="whitespace-nowrap text-[12.5px]">
                    {showMoment(r.createdAt)}
                    <div className="text-[11px] text-ink-tertiary">{humanize(r.kind)}</div>
                  </TD>
                  <TD>
                    <div className="font-medium">{r.fullName}</div>
                    <div className="text-[12px] text-ink-tertiary">
                      {[r.company, r.country].filter(Boolean).join(" · ") || "—"}
                    </div>
                  </TD>
                  <TD className="text-[12.5px]">
                    <a href={`mailto:${r.email}`} className="text-accent hover:underline">
                      {r.email}
                    </a>
                    {r.phone ? <div className="text-ink-tertiary">{r.phone}</div> : null}
                  </TD>
                  <TD className="text-[12.5px]">
                    {r.product ? PRODUCT_LABEL[r.product] ?? r.product : "—"}
                    {r.portfolioSize ? <div className="text-ink-tertiary">{r.portfolioSize}</div> : null}
                    {r.preferredTime ? <div className="text-ink-tertiary">{r.preferredTime}</div> : null}
                  </TD>
                  <TD className="text-[12.5px] max-w-[320px]">
                    <span className="line-clamp-3">{r.message ?? "—"}</span>
                  </TD>
                  <TD>
                    <form action={setDemoRequestStatusAction} className="flex items-center gap-1.5">
                      <input type="hidden" name="id" value={r.id} />
                      <select
                        name="status"
                        defaultValue={r.status}
                        aria-label={`Status for ${r.fullName}`}
                        className="rounded-[8px] border border-line-soft bg-surface px-2 py-1 text-[12.5px]"
                      >
                        {DEMO_REQUEST_STATUSES.map((s) => (
                          <option key={s} value={s}>
                            {s}
                          </option>
                        ))}
                      </select>
                      <button type="submit" className="btn btn-secondary btn-sm">
                        Save
                      </button>
                    </form>
                  </TD>
                </TR>
              ))}
            </TBody>
          </Table>
        </Card>
      )}
    </div>
  );
}
