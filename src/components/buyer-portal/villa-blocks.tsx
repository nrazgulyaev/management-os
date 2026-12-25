/** Blocks shared by the buyer's home, villa and payments pages. Server components. */
import Link from "next/link";
import { CardHead, DateTile, NextCard, StageTrack, type BuildStage } from "@/components/portal/portal-blocks";
import { nextInstallment, type BuyerUnitDetail, type BuyerUnitInstallment, type BuyerUnitMilestone } from "@/lib/buyer-portal/units";
import { showDate } from "@/lib/display";
import { appToday } from "@/lib/timezone";

/** Exact dollars; cents only when there are any. */
export function usd(minor: bigint): string {
  const cents = minor % 100n !== 0n;
  return (Number(minor) / 100).toLocaleString("en-US", {
    style: "currency", currency: "USD",
    minimumFractionDigits: cents ? 2 : 0, maximumFractionDigits: cents ? 2 : 0,
  });
}

/** The report's own figure first, then the share of finished stages. */
export function builtPct(u: BuyerUnitDetail): number | null {
  const stated = u.latestReport?.currentProgressPercentage;
  return stated != null ? Math.round(stated) : u.constructionPercent;
}

export function paidPct(money: BuyerUnitDetail["money"]): number {
  return money.expectedUsdMinor > 0n ? Math.round((Number(money.paidUsdMinor) / Number(money.expectedUsdMinor)) * 100) : 0;
}

export function villaPhoto(u: BuyerUnitDetail): string | null {
  return u.photos.find((p) => p.kind !== "floorplan")?.url ?? u.project.heroImageUrl;
}

export function handoverDate(u: BuyerUnitDetail): string | null {
  return u.latestReport?.expectedHandoverDate ?? u.project.targetHandoverDate;
}

const MAX_STAGES = 6;

function toStages(milestones: BuyerUnitMilestone[]): BuildStage[] {
  const current = milestones.findIndex((m) => m.status !== "done");
  // A long list is cut to the stages around the current one.
  const from = Math.max(0, Math.min((current < 0 ? milestones.length : current) - 2, milestones.length - MAX_STAGES));
  return milestones.slice(from, from + MAX_STAGES).map((m) => ({
    id: m.id,
    name: m.name,
    date: showDate(m.status === "done" ? (m.actualDate ?? m.targetDate) : m.targetDate),
    state: m.status === "done" ? "done" : m.status === "slipped" || m.status === "at_risk" ? "late" : m.status === "in_progress" ? "now" : "ahead",
    note: { done: "Finished", in_progress: "Under way", at_risk: "May be late", slipped: "Late", planned: "Planned" }[m.status],
  }));
}

export function BuildCard({ unit, href }: { unit: BuyerUnitDetail; href?: string }) {
  const pct = builtPct(unit);
  const handover = handoverDate(unit);
  return (
    <section className="soft-card">
      <CardHead
        title={<>How the build is <em>going</em></>}
        note={handover ? `Handover expected on ${showDate(handover)}` : "The handover date is not set yet"}
        href={href}
        link="Open the villa"
      />
      {pct !== null && (
        <p className="rev-total">
          <b>{pct}%</b>
          <span>of the work is done</span>
        </p>
      )}
      {unit.milestones.length > 0 ? (
        <StageTrack stages={toStages(unit.milestones)} />
      ) : (
        <p className="empty-note">The stages of the build have not been published yet.</p>
      )}
    </section>
  );
}

export function NextPayment({ unit, showVilla }: { unit: BuyerUnitDetail; showVilla?: boolean }) {
  const { money } = unit;
  const next = nextInstallment(money.schedule);
  const progress = money.milestoneCount > 0 ? `${money.paidMilestoneCount} of ${money.milestoneCount} payments made` : undefined;
  const villa = showVilla ? ` for ${unit.unit.label}` : "";
  if (!next) {
    return money.milestoneCount > 0 ? (
      <NextCard kicker={`Payments${villa}`} title="All paid" text="There is nothing left to pay on your contract." foot={progress} href="/buyer-portal/payments" link="Receipts" />
    ) : (
      <NextCard kicker={`Payments${villa}`} title="No schedule yet" text="Your payment schedule appears here once the contract is prepared." href="/buyer-portal/contract" link="Contract" />
    );
  }
  const late = next.status === "overdue" || (next.dueDate !== null && next.dueDate < appToday());
  return (
    <NextCard
      kicker={late ? `Payment overdue${villa}` : `Next payment${villa}`}
      title={usd(next.amountUsdMinor - next.paidUsdMinor)}
      text={`${next.name}${next.dueDate ? `, ${late ? "was due" : "due"} ${showDate(next.dueDate)}` : ""}`}
      foot={progress}
      href="/buyer-portal/payments"
      link="Payments"
    />
  );
}

const PAYMENT_STATE: Record<string, string> = {
  paid: "Paid", partially_paid: "Partly paid", overdue: "Overdue", waived: "Waived", cancelled: "Cancelled",
};

export function ScheduleCard({ unit }: { unit: BuyerUnitDetail }) {
  const { money } = unit;
  const next = nextInstallment(money.schedule);
  const at = next ? money.schedule.indexOf(next) : money.schedule.length;
  const from = Math.max(0, Math.min(at - 2, money.schedule.length - 5));
  return (
    <section className="soft-card">
      <CardHead title={<>Your <em>payments</em></>} note={`${usd(money.paidUsdMinor)} paid of ${usd(money.expectedUsdMinor)}`} href="/buyer-portal/payments" link="Full schedule" />
      <div className="pay-bar" aria-hidden><i style={{ width: `${paidPct(money)}%` }} /></div>
      {money.schedule.length === 0 ? (
        <p className="empty-note">Your payment schedule appears here once the contract is prepared.</p>
      ) : (
        <ul className="soft-list">
          {money.schedule.slice(from, from + 5).map((m) => <PaymentRow key={m.id} m={m} next={m.id === next?.id} />)}
        </ul>
      )}
    </section>
  );
}

function PaymentRow({ m, next }: { m: BuyerUnitInstallment; next: boolean }) {
  return (
    <li>
      <PaymentDate dueDate={m.dueDate} late={m.status === "overdue"} />
      <span className="desk-main">
        <span className="desk-title">{m.name}</span>
        <span className="desk-note">{PAYMENT_STATE[m.status] ?? (next ? "Next to pay" : "Later")}</span>
      </span>
      <span className="desk-sum">{usd(m.amountUsdMinor)}</span>
    </li>
  );
}

export function PaymentDate({ dueDate, late }: { dueDate: string | null; late?: boolean }) {
  return dueDate ? <DateTile iso={dueDate} tone={late ? "danger" : undefined} /> : <span className="desk-date" aria-hidden><b>–</b></span>;
}

export interface ReportCardData {
  id: string;
  reportingPeriodEnd: string;
  currentProgressPercentage: string | number | null;
  nextMilestone: string | null;
  worksCompletedSummary: string | null;
}

/** The latest news from the site, on a photo. */
export function ReportShot({ report, photo }: { report: ReportCardData; photo: string | null }) {
  const pct = report.currentProgressPercentage;
  return (
    <Link href={`/buyer-portal/reports/${report.id}`} className="villa-shot quarter-shot" style={{ backgroundImage: `url(${JSON.stringify(photo ?? "/os/project-aerial.webp")})` }}>
      <span className="tagged">Report of {showDate(report.reportingPeriodEnd)}</span>
      <span className="glass">
        <span className="line">
          <b>{report.nextMilestone ?? "News from the site"}</b>
          {pct != null && <b>{Math.round(Number(pct))}%</b>}
        </span>
        {report.worksCompletedSummary && <span className="say">{report.worksCompletedSummary}</span>}
        <span className="line s"><span>Read the report</span></span>
      </span>
    </Link>
  );
}
