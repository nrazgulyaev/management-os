import Link from "next/link";
import { FigureStrip, StateDot, WorkCard, WorkEmpty, WorkHead } from "@/components/dashboard/work-page";
import { InvoiceStatusButton } from "@/components/service-fulfilment/buttons";
import { sumsSaid } from "@/features/guest-services/service-words";
import { billSaid } from "@/features/service-fulfilment/fulfilment-words";
import { listVendorInvoices, type VendorInvoiceRow } from "@/features/service-fulfilment/services";
import { formatMoneyMinor } from "@/lib/money";
import { baliDate, stayDay } from "@/lib/stay-dates";

export const metadata = { title: "Bills of suppliers" };
export const dynamic = "force-dynamic";

function totals(rows: VendorInvoiceRow[]) {
  const by = new Map<string, bigint>();
  for (const { invoice: b } of rows) by.set(b.currency, (by.get(b.currency) ?? 0n) + b.amountMinor);
  return [...by].map(([currency, minor]) => ({ currency, minor }));
}

export default async function VendorInvoicesPage() {
  const rows = await listVendorInvoices({ limit: 200 });
  const today = baliDate();
  const has = (...states: string[]) => rows.filter((r) => states.includes(r.invoice.invoiceStatus));
  const check = has("received", "draft");
  const pay = has("approved").sort((a, b) => (a.invoice.dueDate ?? "9").localeCompare(b.invoice.dueDate ?? "9"));
  const paid = has("paid");
  const late = pay.filter((r) => r.invoice.dueDate && r.invoice.dueDate < today).length;

  return (
    <div className="work">
      <WorkHead crumb={{ href: "/dashboard/service-fulfilment", label: "Who does the work" }} title="Bills of suppliers" lead="Suppliers send a bill from the link of their job. Check it, pay it, mark it as paid." />
      {rows.length === 0 ? (
        <WorkEmpty photo="villa-courtyard" title="No bills yet">
          Make a link for the supplier on the page of a job. They send the bill from their phone, and it appears here.
        </WorkEmpty>
      ) : (
        <>
          <FigureStrip
            lead={{ label: "To pay", value: pay.length, sub: pay.length === 0 ? "Nothing to pay now" : `${sumsSaid(totals(pay))}${late > 0 ? `, ${late} late` : ""}` }}
            rest={[
              { label: "To check", value: check.length, sub: check.length > 0 ? sumsSaid(totals(check)) : "All are checked", tone: check.length > 0 ? "warn" : undefined },
              { label: "Paid", value: paid.length, sub: sumsSaid(totals(paid)) },
            ]}
          />
          {[
            { title: "To check", rows: check },
            { title: "To pay", rows: pay },
            { title: "Paid and closed", rows: has("paid", "rejected", "cancelled") },
          ]
            .filter((g) => g.rows.length > 0)
            .map((g) => (
              <WorkCard key={g.title} title={g.title} count={g.rows.length}>
                <ul className="stays svc-bills">
                  {g.rows.map(({ invoice: b, vendor, fulfilment, serviceName }) => {
                    const state = billSaid(b.invoiceStatus);
                    const over = b.invoiceStatus === "approved" && b.dueDate && b.dueDate < today;
                    return (
                      <li key={b.id} data-past={["paid", "rejected", "cancelled"].includes(b.invoiceStatus) || undefined}>
                        <div className="who">
                          {fulfilment ? <Link href={`/dashboard/service-fulfilment/fulfilments/${fulfilment.id}`}>{vendor?.displayName ?? "Supplier"}</Link> : <b>{vendor?.displayName ?? "Supplier"}</b>}
                          <small>{[serviceName, b.invoiceNumber && `bill ${b.invoiceNumber}`].filter(Boolean).join(", ")}</small>
                        </div>
                        <div className="when">
                          <b>{b.dueDate ? `Pay by ${stayDay(b.dueDate)}` : "No last day"}</b>
                          <small>{b.notes ?? (b.invoiceDate ? `Written ${stayDay(b.invoiceDate)}` : "")}</small>
                        </div>
                        <span className="sum">{formatMoneyMinor(b.amountMinor, b.currency)}</span>
                        <StateDot tone={over ? "danger" : state.tone}>{over ? "Late" : state.label}</StateDot>
                        {(b.invoiceStatus === "received" || b.invoiceStatus === "approved") && (
                          <div className="row-acts">
                            {b.invoiceStatus === "received" && <InvoiceStatusButton id={b.id} action="approve" />}
                            {b.invoiceStatus === "approved" && <InvoiceStatusButton id={b.id} action="paid" />}
                            {b.documentId && (
                              <a className="btn btn-ghost" href={`/api/documents/${b.documentId}/download`}>
                                See the bill
                              </a>
                            )}
                            {b.invoiceStatus === "received" && <InvoiceStatusButton id={b.id} action="reject" />}
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </WorkCard>
            ))}
        </>
      )}
    </div>
  );
}
