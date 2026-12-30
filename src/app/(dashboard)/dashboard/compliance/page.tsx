import Link from "next/link";
import { DbStatusNotice } from "@/components/admin/db-status";
import { ItemButtons, NewItemButton, VillaPick } from "@/components/compliance/compliance-client";
import { FROM, runsOut } from "@/components/compliance/words";
import { DateTile, FigureStrip, StateDot, WorkCard, WorkEmpty, WorkHead, WorkLinks } from "@/components/dashboard/work-page";
import { requirePermission } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { listPickerOptions, listRadarEntries } from "@/features/compliance/server";
import { CATEGORIES, CATEGORY_LABEL, type ComplianceCategory, type RadarEntry } from "@/lib/compliance/compliance-pure";

export const metadata = { title: "Permits and dates" };
export const dynamic = "force-dynamic";

const GROUPS: [string, (e: RadarEntry) => boolean][] = [
  ["Ran out", (e) => e.bucket === "overdue"],
  ["In the next 30 days", (e) => e.bucket === "d30"],
  ["In 1 to 3 months", (e) => e.bucket === "d60" || e.bucket === "d90"],
  ["Later", (e) => e.bucket === "later"],
  ["Without a date", (e) => e.bucket === "none"],
];

export default async function CompliancePage({ searchParams }: { searchParams: Promise<{ villa?: string; category?: string }> }) {
  await requirePermission("documents.read");
  const orgId = await requireOrgId();
  const sp = await searchParams;
  const [all, options] = await Promise.all([listRadarEntries(orgId), listPickerOptions(orgId)]);
  const villa = sp.villa ?? "";
  const category = (CATEGORIES as readonly string[]).includes(sp.category ?? "") ? (sp.category as ComplianceCategory) : "";
  const inVilla = all.filter((e) => !villa || (villa === "company" ? e.villaId === null : e.villaId === villa));
  const entries = inVilla.filter((e) => !category || e.category === category);
  const kinds = CATEGORIES.filter((c) => inVilla.some((e) => e.category === c));
  const href = (c: string) => {
    const q = new URLSearchParams({ ...(villa && { villa }), ...(c && { category: c }) }).toString();
    return `/dashboard/compliance${q ? `?${q}` : ""}`;
  };
  const over = all.filter((e) => e.bucket === "overdue").length;
  const soon = all.filter((e) => e.bucket === "d30").length;
  const next = all.find((e) => e.days !== null && e.days >= 0);

  return (
    <div className="work">
      <WorkHead crumb={{ href: "/dashboard/documents", label: "Documents" }} title="Permits and dates" lead="Licences, leases, insurance, visas and contracts that run out one day. We remind the person in charge 60, 30 and 7 days before." actions={<NewItemButton options={options} />} />
      <DbStatusNotice />
      {all.length === 0 ? (
        <WorkEmpty photo="project-aerial" title="No papers yet">
          Add the first permit, licence or insurance with its date, and nobody has to remember it.
        </WorkEmpty>
      ) : (
        <>
          <FigureStrip
            lead={{ label: "In order", value: `${all.length - over - soon} of ${all.length}`, share: (all.length - over - soon) / all.length, sub: "do not run out in the next 30 days" }}
            rest={[
              { label: "Ran out", value: over, sub: over ? "renew them first" : "none", tone: over ? "danger" : undefined },
              { label: "In 30 days", value: soon, tone: soon ? "warn" : undefined },
              ...(next ? [{ label: "The next one", value: next.days === 0 ? "Today" : `In ${next.days} ${next.days === 1 ? "day" : "days"}`, sub: next.title }] : []),
            ]}
          />
          <div className="chips-line">
            <VillaPick value={villa} villas={options.villas} category={category} />
            <Link href={href("")} aria-current={category ? undefined : "page"}>
              All kinds
            </Link>
            {kinds.map((c) => (
              <Link key={c} href={href(c)} aria-current={c === category ? "page" : undefined}>
                {CATEGORY_LABEL[c]}
              </Link>
            ))}
          </div>
          {entries.length === 0 && <p className="case-none">Nothing like this.</p>}
          {GROUPS.map(([title, fits]) => {
            const rows = entries.filter(fits);
            return (
              rows.length > 0 && (
                <WorkCard key={title} title={title} count={rows.length}>
                  <ul className="stays alarms papers">
                    {rows.map((e) => {
                      const state = runsOut(e);
                      return (
                        <li key={e.key}>
                          {e.expiry ? <DateTile iso={e.expiry} tone={state.tone === "danger" ? "danger" : undefined} /> : <span className="desk-date" aria-hidden />}
                          <div className="who">
                            {e.href ? <Link href={e.href}>{e.title}</Link> : <b>{e.title}</b>}
                            <small>{[CATEGORY_LABEL[e.category], e.expiry && `until ${e.expiry.slice(0, 4)}`].filter(Boolean).join(", ")}</small>
                          </div>
                          <div className="said">
                            {e.villaName ?? "The whole company"}
                            <small>{[e.extra?.staffName, e.reference && `Number ${e.reference}`, FROM[e.source]].filter(Boolean).join(", ")}</small>
                          </div>
                          <StateDot tone={e.status === "renewing" ? "warn" : state.tone}>{e.status === "renewing" ? `Being renewed, ${state.label.toLowerCase()}` : state.label}</StateDot>
                          <div className="acts">
                            {e.registerId ? (
                              <ItemButtons entry={e} options={options} />
                            ) : (
                              e.href && (
                                <Link className="btn btn-sm btn-ghost" href={e.href}>
                                  Open
                                </Link>
                              )
                            )}
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                </WorkCard>
              )
            );
          })}
          <WorkLinks label="Next to it" links={[{ href: "/dashboard/documents", label: "All documents" }]} />
        </>
      )}
    </div>
  );
}
