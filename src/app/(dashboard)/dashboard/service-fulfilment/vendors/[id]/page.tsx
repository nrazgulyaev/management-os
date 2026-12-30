import Link from "next/link";
import { notFound } from "next/navigation";
import { FigureStrip, StateDot, WorkCard } from "@/components/dashboard/work-page";
import { PauseVendorServiceButton, VendorStatusButton } from "@/components/service-fulfilment/buttons";
import { JobRows } from "@/components/service-fulfilment/job-rows";
import { RatingList } from "@/components/service-fulfilment/rating-list";
import { AttachVendorServiceButton } from "@/components/service-fulfilment/supplier-service-form";
import { SupplierEditButton } from "@/components/service-fulfilment/vendor-add-button";
import { sumsSaid } from "@/features/guest-services/service-words";
import { listAllCatalogServices } from "@/features/guest-services/services";
import { CHANNELS, billSaid, supplierKind, supplierSaid } from "@/features/service-fulfilment/fulfilment-words";
import { loadJobPictures } from "@/features/service-fulfilment/job-pictures";
import { getServiceVendorById, listGuestServiceFulfilments, listGuestServiceRatings, listVendorInvoices, listVendorServices } from "@/features/service-fulfilment/services";
import { formatMoneyMinor } from "@/lib/money";
import { notFoundUnlessUuid } from "@/lib/route-params";
import { stayDay } from "@/lib/stay-dates";

export const metadata = { title: "Supplier" };
export const dynamic = "force-dynamic";

const minutes = (n: number) => (n % 60 === 0 && n > 0 ? `${n / 60} ${n === 60 ? "hour" : "hours"}` : `${n} minutes`);

export default async function VendorDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  notFoundUnlessUuid(id);
  const v = await getServiceVendorById(id);
  if (!v) notFound();
  const [services, jobs, bills, ratings, menu] = await Promise.all([
    listVendorServices(id),
    listGuestServiceFulfilments({ vendorId: id, limit: 50 }),
    listVendorInvoices({ vendorId: id, limit: 50 }),
    listGuestServiceRatings({ vendorId: id, limit: 20 }),
    listAllCatalogServices({ status: "active", limit: 500 }),
  ]);
  const pictures = await loadJobPictures(jobs);
  const state = supplierSaid(v.status);
  const open = jobs.filter((j) => !["completed", "cancelled", "failed", "no_show"].includes(j.fulfilment.status)).length;
  const owed = new Map<string, bigint>();
  for (const { invoice: b } of bills) if (["received", "approved"].includes(b.invoiceStatus)) owed.set(b.currency, (owed.get(b.currency) ?? 0n) + b.amountMinor);
  const digits = v.contactPhone?.replace(/\D/g, "").replace(/^0/, "62");

  return (
    <div className="work case-page">
      <nav className="case-crumb" aria-label="Where you are">
        <Link href="/dashboard/service-fulfilment/vendors">Suppliers</Link>
        <span>{v.displayName}</span>
      </nav>
      <header className="page-header">
        <div className="left">
          <h1>{v.displayName}</h1>
          <p>
            <StateDot tone={state.tone}>{state.label}</StateDot>
          </p>
        </div>
        <div className="actions">
          <SupplierEditButton supplier={v} />
          {v.status === "active" ? <VendorStatusButton id={v.id} action="pause" /> : <VendorStatusButton id={v.id} action="resume" />}
          {v.status !== "archived" && <VendorStatusButton id={v.id} action="archive" />}
        </div>
      </header>
      <FigureStrip
        lead={{ label: "Guests rate them", value: v.ratingAverage === null || v.ratingCount === 0 ? "Not yet" : `${Number(v.ratingAverage).toFixed(1)} of 5`, sub: v.ratingCount === 1 ? "1 rating" : `${v.ratingCount} ratings`, share: v.ratingAverage === null || v.ratingCount === 0 ? undefined : Number(v.ratingAverage) / 5 }}
        rest={[
          { label: "Jobs now", value: open, sub: `${jobs.filter((j) => j.fulfilment.status === "completed").length} done` },
          { label: "We owe them", value: owed.size === 0 ? "Nothing" : sumsSaid([...owed].map(([currency, minor]) => ({ currency, minor }))), sub: "Bills that are not paid" },
        ]}
      />

      <div className="case-cols">
        <main className="case-stack">
          <WorkCard
            title="What they do for us"
            count={services.length}
            aside={<AttachVendorServiceButton vendorId={v.id} currency={v.defaultCurrency} services={menu.map((s) => ({ id: s.id, label: s.villaCode ? `${s.name}, only ${s.villaCode}` : s.name }))} />}
          >
            {services.length === 0 ? (
              <p className="case-none">Nothing yet. Add a service and what they take for it.</p>
            ) : (
              <ul className="money-lines">
                {services.map(({ link, service }) => (
                  <li key={link.id} data-muted={link.status !== "active" || undefined}>
                    <div>
                      <b>{service?.name ?? "Service"}</b>
                      <small>
                        {[link.status !== "active" && "paused", link.minNoticeMinutes && `tell them ${minutes(link.minNoticeMinutes)} ahead`, link.leadTimeMinutes && `takes ${minutes(link.leadTimeMinutes)}`, link.notes].filter(Boolean).join(", ") || "Any time"}
                      </small>
                    </div>
                    <span className="svc-cost">
                      {link.baseCostMinor === null ? "No price" : formatMoneyMinor(link.baseCostMinor, link.currency ?? v.defaultCurrency)}
                      {link.status === "active" && <PauseVendorServiceButton vendorId={v.id} serviceId={link.serviceId} />}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </WorkCard>
          <WorkCard title="Jobs" count={jobs.length}>
            {jobs.length === 0 ? <p className="case-none">No jobs yet.</p> : <JobRows jobs={jobs} {...pictures} />}
          </WorkCard>
          {ratings.length > 0 && (
            <WorkCard title="What guests said" count={ratings.length}>
              <RatingList rows={ratings.map((r) => ({ ...r, vendorName: null }))} />
            </WorkCard>
          )}
        </main>
        <aside className="case-side">
          <section>
            <h2>Contact</h2>
            <b>{v.contactName ?? v.contactPhone ?? v.contactEmail ?? "Not added"}</b>
            {v.contactPhone && v.contactName && <p>{v.contactPhone}</p>}
            {v.preferredChannel && <p>Answers best by {v.preferredChannel === "whatsapp" ? "WhatsApp" : (CHANNELS[v.preferredChannel] ?? v.preferredChannel).toLowerCase()}</p>}
            {(v.contactPhone || v.contactEmail) && (
              <div className="ways">
                {digits && (
                  <a href={`https://wa.me/${digits}`} target="_blank" rel="noopener noreferrer">
                    WhatsApp
                  </a>
                )}
                {v.contactPhone && <a href={`tel:${v.contactPhone.replace(/[^\d+]/g, "")}`}>Call</a>}
                {v.contactEmail && <a href={`mailto:${v.contactEmail}`}>Email</a>}
              </div>
            )}
          </section>
          <section>
            <h2>What they do</h2>
            <b>{supplierKind(v.vendorType)}</b>
            {v.serviceArea && <p>{v.serviceArea}</p>}
          </section>
          {v.legalName && (
            <section>
              <h2>Company for bills</h2>
              <b>{v.legalName}</b>
            </section>
          )}
          {v.internalNotes && (
            <section>
              <h2>For the team</h2>
              <p>{v.internalNotes}</p>
            </section>
          )}
          {bills.length > 0 && (
            <section>
              <h2>Last bills</h2>
              {bills.slice(0, 3).map(({ invoice: b }) => (
                <p key={b.id}>
                  {formatMoneyMinor(b.amountMinor, b.currency)}, {billSaid(b.invoiceStatus).label.toLowerCase()}
                  {b.dueDate && b.invoiceStatus !== "paid" ? `, by ${stayDay(b.dueDate)}` : ""}
                </p>
              ))}
              <div className="ways">
                <Link href="/dashboard/service-fulfilment/invoices">All bills</Link>
              </div>
            </section>
          )}
        </aside>
      </div>
    </div>
  );
}
