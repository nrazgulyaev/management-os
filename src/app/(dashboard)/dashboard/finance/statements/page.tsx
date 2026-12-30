import Link from "next/link";
import { DbStatusNotice } from "@/components/admin/db-status";
import { FigureStrip, StateDot, VillaThumb, WorkCard, WorkEmpty, WorkHead } from "@/components/dashboard/work-page";
import { OWNER_ANSWER, STATEMENT_STATE, isStatementCancelled, isStatementOut } from "@/components/finance/statement-words";
import {
  listOwnerStatements,
  listStatementPeriods,
} from "@/features/finance/services";
import { showTotals } from "@/features/finance/totals";
import { getVillaHeroUrls } from "@/features/owner-portal/get-owner-insights";
import { listVillas } from "@/features/villas/services";
import { listProjects } from "@/features/projects/services";
import { listOwners } from "@/features/owners/services";
import { SendStatementsButton } from "@/components/finance/send-statements-button";
import { StatementAddButton } from "@/components/finance/statement-add-button";
import { formatMoneyMinor } from "@/lib/money";
import { humanize } from "@/lib/display";

export const metadata = { title: "Owner statements" };
export const dynamic = "force-dynamic";

const TABS: { key: string; label: string; has: (status: string) => boolean }[] = [
  { key: "approve", label: "To approve", has: (s) => STATEMENT_STATE[s]?.words === "To approve" },
  { key: "send", label: "To send", has: (s) => s === "approved" },
  { key: "sent", label: "Sent", has: isStatementOut },
  { key: "disputed", label: "Disputed", has: (s) => s === "disputed" },
];

export default async function StatementsPage({ searchParams }: { searchParams: Promise<{ status?: string }> }) {
  const sp = await searchParams;
  const tab = TABS.find((t) => t.key === sp.status);
  const [rows, owners, villas, projects, periods] = await Promise.all([
    listOwnerStatements(),
    listOwners(),
    listVillas(),
    listProjects(),
    listStatementPeriods(),
  ]);
  const ownerOpts = owners.map((o) => ({ id: o.id, label: o.displayName }));
  const villaOpts = villas.map((v) => ({ id: v.id, label: `${v.unitCode} · ${v.projectName}` }));
  const projectOpts = projects.map((p) => ({ id: p.id, label: p.name }));
  const periodOpts = periods.map((p) => ({ id: p.id, label: p.label }));


  const of = (key: string) => rows.filter((s) => TABS.find((t) => t.key === key)!.has(s.status)).length;
  const valid = rows.filter((s) => !isStatementCancelled(s.status));
  const latest = valid.filter((s) => s.periodId === valid[0]?.periodId);
  const latestOut = latest.filter((s) => isStatementOut(s.status)).length;

  const shown = tab ? rows.filter((s) => tab.has(s.status)) : rows;
  // The rows come newest month first.
  const months = [...new Set(shown.map((s) => s.periodId))].map((id) => shown.filter((s) => s.periodId === id));
  const photos = await getVillaHeroUrls([...new Set(shown.flatMap((s) => (s.villaId ? [s.villaId] : [])))]).catch(
    (): Record<string, string> => ({}),
  );

  const add = <StatementAddButton owners={ownerOpts} villas={villaOpts} projects={projectOpts} periods={periodOpts} />;
  const sendable = rows
    .filter((s) => ["draft", "issued", "approved"].includes(s.status) && s.ownerState !== "disputed")
    .map((s) => ({
      id: s.id,
      ownerName: s.ownerName,
      email: s.ownerEmail ?? null,
      what: [s.periodLabel, s.villaCode ?? s.projectName].filter(Boolean).join(", "),
      net: formatMoneyMinor(s.netPayoutMinor, s.currency),
      below: s.netPayoutMinor < 0n,
      draft: s.status !== "approved",
    }));

  return (
    <div className="work">
      <WorkHead
        crumb={{ href: "/dashboard/finance", label: "Finance" }}
        title="Owner statements"
        lead="What each owner earned, month by month. Sending a statement adds its net to the owner's balance."
        actions={
          <>
            <Link href="/dashboard/finance/statements/annual" className="btn btn-secondary btn-sm">
              Year summary
            </Link>
            {add}
            {sendable.length > 0 && <SendStatementsButton statements={sendable} />}
          </>
        }
      />
      <DbStatusNotice />

      {rows.length === 0 ? (
        <WorkEmpty photo="villa-pool" title="No owner statements yet" actions={add}>
          A statement collects a month of bookings, fees and expenses for one owner. Create the first one here, or for all owners at once on the Finance page.
        </WorkEmpty>
      ) : (
        <>
          {latest.length > 0 && (
            <FigureStrip
              lead={{
                label: `Sent for ${latest[0]!.periodLabel}`,
                value: `${latestOut} of ${latest.length}`,
                share: latestOut / latest.length,
                sub: `${showTotals(latest.map((s) => ({ amountMinor: s.netPayoutMinor, currency: s.currency })))} for owners`,
              }}
              rest={[
                { label: "To approve", value: of("approve"), sub: "check and approve", tone: of("approve") > 0 ? "danger" : undefined },
                { label: "To send", value: of("send"), sub: "approved, not sent yet", tone: of("send") > 0 ? "danger" : undefined },
                { label: "Disputed", value: of("disputed"), sub: "the owner does not agree", tone: of("disputed") > 0 ? "danger" : undefined },
              ]}
            />
          )}
          <WorkCard
            title={tab?.label ?? "By month"}
            count={shown.length}
            aside={
              <nav className="work-seg" aria-label="Which statements to show">
                <Link href="/dashboard/finance/statements" aria-current={tab ? undefined : "page"}>
                  All
                </Link>
                {TABS.map((t) => (
                  <Link key={t.key} href={`/dashboard/finance/statements?status=${t.key}`} aria-current={t === tab ? "page" : undefined}>
                    {t.label}
                  </Link>
                ))}
              </nav>
            }
          >
            {shown.length === 0 && <p className="empty-note">Nothing here right now.</p>}
            {months.map((list, i) => (
              // Older months stay folded; their total is in the heading.
              <details key={list[0]!.periodId} className="work-group" open={i < 2}>
                <summary>
                  {list[0]!.periodLabel} <span>{list.length}</span>
                  <em>
                    {showTotals(list.filter((s) => !isStatementCancelled(s.status)).map((s) => ({ amountMinor: s.netPayoutMinor, currency: s.currency })))}
                  </em>
                </summary>
                <ul className="stays sheets">
                  {list.map((s) => {
                    const state = STATEMENT_STATE[s.status] ?? { tone: "quiet" as const, words: String(humanize(s.status)) };
                    return (
                      <li key={s.id}>
                        <VillaThumb url={s.villaId ? photos[s.villaId] : undefined} code={s.villaCode} />
                        <div className="who">
                          <Link href={`/dashboard/finance/statements/${s.id}`}>{s.ownerName}</Link>
                          <small>{[s.villaCode ?? s.projectName, s.statementCode].filter(Boolean).join(" · ")}</small>
                        </div>
                        <StateDot tone={state.tone}>{state.words}</StateDot>
                        <span className="said">{isStatementOut(s.status) || s.ownerState === "disputed" ? (OWNER_ANSWER[s.ownerState] ?? "") : ""}</span>
                        <span className="sum">{formatMoneyMinor(s.netPayoutMinor, s.currency)}</span>
                      </li>
                    );
                  })}
                </ul>
              </details>
            ))}
          </WorkCard>
        </>
      )}
    </div>
  );
}
