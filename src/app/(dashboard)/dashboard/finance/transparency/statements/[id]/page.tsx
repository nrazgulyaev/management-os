import Link from "next/link";
import { notFound } from "next/navigation";
import { FigureStrip, StateDot, WorkCard, WorkHead } from "@/components/dashboard/work-page";
import { StatementPart } from "@/components/finance/admin-source-trace-card";
import { CheckOne, CloseQuestion } from "@/components/finance/check-buttons";
import { getCurrentUserContext, hasPermission } from "@/features/auth/permissions";
import { generateStatementExplanation } from "@/features/finance/explanation";
import { getOwnerStatementById, listStatementLines } from "@/features/finance/services";
import { checkWords } from "@/features/statement-transparency/check-words";
import {
  getStatementExplanationSnapshot,
  listStatementReconciliationWarnings,
  listStatementSourceGroupLines,
  listStatementSourceGroups,
} from "@/features/statement-transparency/services";
import { mapPoolAll } from "@/lib/db/map-pool";
import { formatMoneyMinor } from "@/lib/money";
import { notFoundUnlessUuid } from "@/lib/route-params";
import { stayMoment } from "@/lib/stay-dates";

export const metadata = { title: "Statement check" };
export const dynamic = "force-dynamic";

const CLOSED: Record<string, string> = { resolved: "Put right", dismissed: "It is fine" };

export default async function StatementCheckPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  notFoundUnlessUuid(id);
  const [statement, me] = await Promise.all([getOwnerStatementById(id), getCurrentUserContext()]);
  if (!statement) notFound();
  const [groups, links, snapshot, warnings, lines] = await mapPoolAll(
    [
      () => listStatementSourceGroups(id),
      () => listStatementSourceGroupLines(id),
      () => getStatementExplanationSnapshot(id),
      () => listStatementReconciliationWarnings(id),
      () => listStatementLines(id),
    ] as const,
    4,
  );
  const canCheck = hasPermission(me, "statement_transparency.manage");
  const canClose = hasPermission(me, "statement_reconciliation.manage");
  const open = warnings.filter((w) => !(w.status in CLOSED));
  const closed = warnings.filter((w) => w.status in CLOSED);
  const plain = generateStatementExplanation(statement, lines);
  const points = Array.isArray(snapshot?.bulletPoints) ? (snapshot.bulletPoints as string[]) : plain.bullets;
  const byId = new Map(lines.map((l) => [l.id, l]));
  const lineOf = (w: (typeof warnings)[number]) => (w.sourceTable === "statement_lines" && w.sourceId ? byId.get(w.sourceId) : undefined);
  const money = (minor: bigint) => formatMoneyMinor(minor, statement.currency, { compact: true });

  return (
    <div className="work">
      <WorkHead
        crumb={{ href: "/dashboard/finance/transparency", label: "Statement checks" }}
        title={`${statement.ownerName}, ${statement.periodLabel}`}
        lead={snapshot?.generatedAt ? `Checked ${stayMoment(snapshot.generatedAt)}. The check only reads: it changes nothing in the statement.` : "Not checked yet."}
        actions={
          <>
            <Link href={`/dashboard/finance/statements/${id}`} className="btn btn-secondary btn-sm">
              Open the statement
            </Link>
            <a href={`/dashboard/finance/statements/${id}/pdf`} className="btn btn-secondary btn-sm">
              PDF for the owner
            </a>
            {canCheck && <CheckOne statementId={id} />}
          </>
        }
      />
      <FigureStrip
        lead={{ label: "For the owner", value: money(statement.netPayoutMinor), sub: `${lines.length === 1 ? "1 line" : `${lines.length} lines`} in the statement` }}
        rest={[
          { label: "Income", value: money(statement.grossRevenueMinor) },
          { label: "Questions", value: open.length, sub: open.length > 0 ? "Sort them out before you send" : "Nothing to look at", tone: open.some((w) => w.severity === "critical") ? "danger" : open.length > 0 ? "warn" : undefined },
        ]}
      />

      {open.length > 0 && (
        <WorkCard title="To look at" count={open.length}>
          <ul className="stays questions">
            {open.map((w) => {
              const words = checkWords(w.warningType);
              const line = lineOf(w);
              return (
                <li key={w.id}>
                  <div className="who">
                    <b>{words.title}</b>
                    {line && (
                      <small>
                        {line.description}, {formatMoneyMinor(line.amountMinor, line.currency)}
                      </small>
                    )}
                  </div>
                  <p>{words.text}</p>
                  {canClose && (
                    <div className="do">
                      <CloseQuestion warningId={w.id} />
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </WorkCard>
      )}

      <div className="work-main">
        <WorkCard title="What the total is made of" note="Open a part to see its lines and where each one comes from.">
          {groups.length === 0 ? (
            <p className="case-none">Check the statement first, and its parts appear here.</p>
          ) : (
            <div className="stmt-parts">
              {groups.map((g) => (
                <StatementPart key={g.id} group={g} links={links.filter((l) => l.statementSourceGroupId === g.id)} lines={byId} />
              ))}
            </div>
          )}
        </WorkCard>
        <WorkCard title="What the owner reads">
          <div className="stmt-told">
            <h3>{snapshot?.headline ?? plain.headline}</h3>
            <ul>
              {points.map((b) => (
                <li key={b}>{b}</li>
              ))}
            </ul>
            {snapshot?.payoutExplanation && !points.includes(snapshot.payoutExplanation) && <p>{snapshot.payoutExplanation}</p>}
          </div>
        </WorkCard>
      </div>

      {closed.length > 0 && (
        <details className="work-group">
          <summary>
            Closed questions <span>{closed.length}</span>
          </summary>
          <ul className="money-lines">
            {closed.map((w) => (
              <li key={w.id}>
                <div>
                  <b>{checkWords(w.warningType).title}</b>
                  {lineOf(w) && <small>{lineOf(w)!.description}</small>}
                </div>
                <StateDot tone="quiet">{CLOSED[w.status]}</StateDot>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
