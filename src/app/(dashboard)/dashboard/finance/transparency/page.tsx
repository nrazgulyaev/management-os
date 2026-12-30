import Link from "next/link";
import { FigureStrip, StateDot, VillaThumb, WorkCard, WorkEmpty, WorkHead } from "@/components/dashboard/work-page";
import { CheckAll } from "@/components/finance/check-buttons";
import { getCurrentUserContext, hasPermission } from "@/features/auth/permissions";
import { getVillaHeroUrls } from "@/features/owner-portal/get-owner-insights";
import { checkWords } from "@/features/statement-transparency/check-words";
import { listTransparencyStatementRows, type AdminTransparencyStatementRow } from "@/features/statement-transparency/services";
import { stayMoment } from "@/lib/stay-dates";

export const metadata = { title: "Statement checks" };
export const dynamic = "force-dynamic";

const SHOWN = 30;

function Rows({ rows, photos }: { rows: AdminTransparencyStatementRow[]; photos: Record<string, string> }) {
  return (
    <ul className="stays checks">
      {rows.map((r) => (
        <li key={r.id}>
          <VillaThumb url={photos[r.villaId ?? ""]} code={r.villaCode ?? "All"} />
          <div className="who">
            <Link href={`/dashboard/finance/transparency/statements/${r.id}`}>{r.ownerLabel ?? r.statementCode}</Link>
            <small>{[r.periodLabel, r.villaCode].filter(Boolean).join(", ")}</small>
          </div>
          <span className="said">
            {r.openTypes.slice(0, 2).map((t) => (
              <span key={t}>{checkWords(t).title}</span>
            ))}
            {r.openTypes.length > 2 && <span>and more</span>}
          </span>
          {r.openWarningCount > 0 ? (
            <StateDot tone={r.criticalCount > 0 ? "danger" : "warn"}>{r.openWarningCount} to look at</StateDot>
          ) : r.hasExplanationSnapshot ? (
            <StateDot tone="ok">All clear</StateDot>
          ) : (
            <StateDot tone="quiet">Not checked yet</StateDot>
          )}
        </li>
      ))}
    </ul>
  );
}

export default async function StatementChecksPage({ searchParams }: { searchParams: Promise<{ all?: string }> }) {
  const [{ all }, me, found] = await Promise.all([searchParams, getCurrentUserContext(), listTransparencyStatementRows({ limit: 400 })]);
  const rows = found.filter((r) => r.status !== "voided");
  const canCheck = hasPermission(me, "statement_transparency.manage");
  const open = rows.filter((r) => r.openWarningCount > 0).sort((a, b) => b.criticalCount - a.criticalCount);
  const rest = rows.filter((r) => r.openWarningCount === 0);
  const clear = rest.filter((r) => r.hasExplanationSnapshot).length;
  const last = rows.map((r) => r.lastGeneratedAt).filter((d): d is string => d !== null).sort().at(-1);
  const shown = all ? rest : rest.slice(0, SHOWN);
  const photos = await getVillaHeroUrls([...new Set([...open, ...shown].flatMap((r) => r.villaId ?? []))]).catch((): Record<string, string> => ({}));
  const questions = open.reduce((n, r) => n + r.openWarningCount, 0);

  return (
    <div className="work">
      <WorkHead
        crumb={{ href: "/dashboard/finance", label: "Finance" }}
        title="Statement checks"
        lead="Every statement is checked each day: is all income and every cost of the month in it, and can each line be explained to the owner."
        actions={canCheck && rows.length > 0 && <CheckAll />}
      />
      {rows.length === 0 ? (
        <WorkEmpty photo="villa-courtyard" title="No statements yet" actions={<Link href="/dashboard/finance/statements" className="btn btn-primary">Go to statements</Link>}>
          Make the first owner statement, and it is checked here by itself.
        </WorkEmpty>
      ) : (
        <>
          <FigureStrip
            lead={{ label: "Statements without questions", value: `${clear} of ${rows.length}`, share: clear / rows.length, sub: last ? `Last checked ${stayMoment(new Date(last))}` : "Not checked yet" }}
            rest={[
              { label: "To look at", value: open.length, sub: questions === 1 ? "1 question" : `${questions} questions`, tone: open.length > 0 ? "warn" : undefined },
              { label: "Serious", value: open.filter((r) => r.criticalCount > 0).length, sub: "Sort these out before you send", tone: open.some((r) => r.criticalCount > 0) ? "danger" : undefined },
            ]}
          />
          {open.length > 0 && (
            <WorkCard title="To look at" count={open.length}>
              <Rows rows={open} photos={photos} />
            </WorkCard>
          )}
          {rest.length > 0 && (
            <WorkCard title={open.length > 0 ? "The others" : "All statements"} count={rest.length}>
              <Rows rows={shown} photos={photos} />
              {shown.length < rest.length && (
                <p className="work-more">
                  {shown.length} of {rest.length}
                  <Link href="?all=1" scroll={false} className="btn btn-secondary btn-sm">
                    Show all
                  </Link>
                </p>
              )}
            </WorkCard>
          )}
        </>
      )}
    </div>
  );
}
