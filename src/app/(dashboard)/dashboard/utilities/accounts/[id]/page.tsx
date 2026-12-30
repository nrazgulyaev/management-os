import Link from "next/link";
import { notFound } from "next/navigation";
import { RevenueLine } from "@/components/dashboard/overview-v3/overview-top";
import { FigureStrip, StateDot, WorkCard, type Figure } from "@/components/dashboard/work-page";
import { UtilityAccountEditButton, UtilityAccountStatusButton } from "@/components/utilities/account-add-button";
import { AddBillButton } from "@/components/utilities/bill-forms";
import { BillRows } from "@/components/utilities/bill-rows";
import { AddReadingButton } from "@/components/utilities/reading-form";
import { ReadingRows } from "@/components/utilities/reading-rows";
import { getCurrentUserContext, hasPermission } from "@/features/auth/permissions";
import { monthName } from "@/features/finance/month-pure";
import { sumsSaid } from "@/features/guest-services/service-words";
import { getVillaHeroUrls } from "@/features/owner-portal/get-owner-insights";
import { sums } from "@/features/utilities/overview";
import { classifyReadingFreshness, classifyUtilityBalance } from "@/features/utilities/risk-pure";
import { detectSpike, lastNMonthKeys, monthlyConsumption, sumAmountsByMonth } from "@/features/utilities/rollup-pure";
import { getUtilityAccountById, listUtilityPaymentReminders, listUtilityReadings } from "@/features/utilities/services";
import { amountSaid, billSaid, hasMeter, isOpenBill, kindName, kindUnit, readSaid, usedMore } from "@/features/utilities/words";
import { listVillas } from "@/features/villas/services";
import { formatMoneyMinor } from "@/lib/money";
import { notFoundUnlessUuid } from "@/lib/route-params";
import { baliDate } from "@/lib/stay-dates";

export const metadata = { title: "Utility account" };
export const dynamic = "force-dynamic";

/** The next day the bill comes on, not earlier than today; a week from now when nobody wrote the day down. */
function nextBillDay(day: number | null, today: string): string {
  const [y, m, d] = today.split("-").map(Number) as [number, number, number];
  if (day === null) return new Date(Date.UTC(y, m - 1, d + 7)).toISOString().slice(0, 10);
  const inMonth = (add: number) => {
    const last = new Date(Date.UTC(y, m + add, 0)).getUTCDate();
    return new Date(Date.UTC(y, m - 1 + add, Math.min(day, last))).toISOString().slice(0, 10);
  };
  return inMonth(0) >= today ? inMonth(0) : inMonth(1);
}

const ORDINAL = (n: number) => `${n}${n % 100 > 10 && n % 100 < 14 ? "th" : (["th", "st", "nd", "rd"][n % 10] ?? "th")}`;

export default async function UtilityAccountPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  notFoundUnlessUuid(id);
  const [account, readings, reminders, villas, me] = await Promise.all([
    getUtilityAccountById(id),
    listUtilityReadings({ utilityAccountId: id, limit: 400 }),
    listUtilityPaymentReminders({ utilityAccountId: id, newest: true, limit: 200 }),
    listVillas(),
    getCurrentUserContext(),
  ]);
  if (!account) notFound();

  const today = baliDate();
  const now = new Date(Date.now() + 8 * 3_600_000).toISOString().slice(0, 16);
  const villa = villas.find((v) => v.id === account.villaId);
  const place = villa?.name || account.villaCode || account.projectName || "Whole company";
  const photo = account.villaId ? (await getVillaHeroUrls([account.villaId]).catch((): Record<string, string> => ({})))[account.villaId] : undefined;
  const closed = account.status !== "active";
  const money = (minor: number, compact = false) => formatMoneyMinor(minor, account.currency, { compact });

  const metered = hasMeter(account);
  const usage = monthlyConsumption(readings.flatMap((r) => (r.readingType === "meter" && r.readingValue !== null ? [{ readingAt: r.readingAt, readingValue: r.readingValue }] : [])));
  const jump = detectSpike(usage);
  const stale = metered && classifyReadingFreshness({ lastReadingAt: readings[0]?.readingAt ?? null, staleAfterDays: 30 }) !== "ok";
  const lastUse = usage.at(-1);
  const left = readings.find((r) => r.balanceMinor !== null && r.readingType !== "bill_amount") ?? null;
  const level = classifyUtilityBalance(left?.balanceMinor ?? null, account);

  const bills = reminders.map((b) => ({ ...b, place, inExpenses: Boolean(b.linkedExpenseLineId) }));
  const toPay = bills.filter(isOpenBill).sort((x, y) => x.dueDate.localeCompare(y.dueDate));
  const done = bills.filter((b) => !isOpenBill(b));
  const late = toPay.filter((b) => billSaid(b, today).label === "Late").length;

  const months = lastNMonthKeys(6, new Date(`${today}T00:00:00Z`));
  const used = new Map(usage.map((u) => [u.month, u.units]));
  const billed = sumAmountsByMonth(bills.flatMap((b) => (b.status !== "cancelled" && b.amountMinor !== null && b.currency === account.currency ? [{ month: b.dueDate.slice(0, 7), amountMinor: b.amountMinor }] : [])));
  const line = (by: Map<string, number>, say: (v: number) => string) => months.filter((m) => (by.get(m) ?? 0) > 0).map((m) => ({ label: monthName(m, "short"), value: by.get(m)!, display: say(by.get(m)!) }));
  const drawn = (by: Map<string, number>) => months.filter((m) => (by.get(m) ?? 0) > 0).length >= 2;

  const pay: Figure = { label: "To pay", value: toPay.length === 0 ? "Nothing" : sumsSaid(sums(toPay)), sub: toPay.length === 0 ? "All bills are paid" : [toPay.length === 1 ? "1 bill" : `${toPay.length} bills`, late > 0 && `${late} late`].filter(Boolean).join(", "), tone: late > 0 ? "danger" : undefined };
  const month: Figure = { label: "Usual month", value: account.averageMonthlyCostMinor === null ? "Not set" : money(account.averageMonthlyCostMinor) };
  const figures: Figure[] = [
    ...(account.tokenMeter
      ? [{ label: "Left on the meter", value: left?.balanceMinor == null ? "Not read yet" : money(left.balanceMinor), sub: left ? `${readSaid(left.readingAt)}${level === "ok" ? "" : level === "critical" ? ", almost empty" : ", running low"}` : "Write down what it shows" }]
      : metered
        ? [{ label: lastUse ? `Used in ${monthName(lastUse.month).split(" ")[0]}` : "Used in a month", value: lastUse ? amountSaid(lastUse.units, account.utilityType) : "Not known", sub: jump ? `${Math.round(jump.pct * 100)}% more than the month before` : readings[0] ? readSaid(readings[0].readingAt) : "It takes readings of two months" }]
        : []),
    pay,
    month,
  ];

  const canWrite = hasPermission(me, "utilities.write");
  const canPay = hasPermission(me, "utilities.pay");

  return (
    <div className="work case-page">
      <nav className="case-crumb" aria-label="Where you are">
        <Link href="/dashboard/utilities">Utilities</Link>
        <Link href="/dashboard/utilities/accounts">Accounts</Link>
        <span>{`${kindName(account.utilityType)}, ${place}`}</span>
      </nav>
      <header className="page-header">
        <div className="left">
          <h1>{`${kindName(account.utilityType)}, ${place}`}</h1>
          <p>
            {closed ? (
              <StateDot tone="quiet">Closed</StateDot>
            ) : level !== "ok" ? (
              <StateDot tone={level === "critical" ? "danger" : "warn"}>{level === "critical" ? "Almost empty, top it up today" : "Running low, top it up"}</StateDot>
            ) : jump ? (
              <StateDot tone={jump.severity === "danger" ? "danger" : "warn"}>{`${usedMore(jump)} in ${monthName(jump.month).split(" ")[0]}`}</StateDot>
            ) : stale ? (
              <StateDot tone="warn">{readings[0] ? "Not read lately" : "Never read"}</StateDot>
            ) : (
              <StateDot tone="ok">All well</StateDot>
            )}
          </p>
        </div>
        {canWrite && (
          <div className="actions">
            {closed ? (
              <UtilityAccountStatusButton id={account.id} closed />
            ) : (
              <>
                <UtilityAccountStatusButton id={account.id} closed={false} />
                <UtilityAccountEditButton account={account} />
                <AddBillButton accountId={account.id} currency={account.currency} usualMinor={account.averageMonthlyCostMinor} dueDate={nextBillDay(account.billingCycleDay, today)} />
                {metered && <AddReadingButton accountId={account.id} utilityType={account.utilityType} prepaid={account.tokenMeter} currency={account.currency} now={now} />}
              </>
            )}
          </div>
        )}
      </header>

      <FigureStrip lead={figures[0]!} rest={figures.slice(1)} />

      <div className="case-cols">
        <main className="case-stack">
          {toPay.length > 0 && (
            <WorkCard title="To pay" count={toPay.length}>
              <BillRows bills={toPay} today={today} canPay={canPay} canWrite={canWrite} own />
            </WorkCard>
          )}
          {drawn(used) && (
            <WorkCard title="How much it uses" note={`${kindUnit(account.utilityType)} by month, from the readings.`}>
              <RevenueLine pad={false} topLabel="most" ariaLabel="Use by month" data={line(used, (v) => v.toLocaleString("en-US", { maximumFractionDigits: 1 }))} />
            </WorkCard>
          )}
          {drawn(billed) && (
            <WorkCard title="What it costs" note="Bills by month.">
              <RevenueLine pad={false} topLabel="most" ariaLabel="Bills by month" data={line(billed, (v) => money(v, true))} />
            </WorkCard>
          )}
          {metered && (
            <WorkCard title="Readings" count={readings.length}>
              {readings.length === 0 ? <p className="case-none">Nobody has read this meter yet.</p> : <ReadingRows rows={readings.slice(0, 12)} />}
            </WorkCard>
          )}
          <WorkCard title="Paid and cancelled bills" count={done.length}>
            {done.length === 0 ? <p className="case-none">Nothing yet.</p> : <BillRows bills={done.slice(0, 24)} today={today} canPay={canPay} canWrite={canWrite} own />}
          </WorkCard>
        </main>
        <aside className="case-side">
          {photo && <div className="ut-photo" style={{ backgroundImage: `url(${JSON.stringify(photo)})` }} aria-hidden />}
          <section>
            <h2>{account.villaId ? "Villa" : "Shared by"}</h2>
            <b>{account.villaId ? <Link href={`/dashboard/villas/${account.villaId}`}>{place}</Link> : place}</b>
            {!account.villaId && <p>{`${account.serves === "office" ? "For our office. " : account.projectId ? "For the common areas. " : ""}${account.bearer === "shared" ? "The owners share its bills through the service charge." : "Our company pays its bills."}`}</p>}
          </section>
          <section>
            <h2>Company</h2>
            <b>{account.providerName ?? "Not written down"}</b>
            {account.accountNumber && <p>Number {account.accountNumber}</p>}
          </section>
          <section>
            <h2>How we pay</h2>
            <b>{account.tokenMeter ? "Prepaid, we top it up" : "By the bill"}</b>
            {account.billingCycleDay !== null && <p>The bill comes on the {ORDINAL(account.billingCycleDay)}</p>}
          </section>
          {account.tokenMeter && (
            <section>
              <h2>We warn you at</h2>
              <b>{account.lowBalanceThresholdMinor === null ? "Not set" : money(account.lowBalanceThresholdMinor)}</b>
              {account.criticalBalanceThresholdMinor !== null && <p>Urgent at {money(account.criticalBalanceThresholdMinor)}</p>}
            </section>
          )}
          {account.notes && (
            <section>
              <h2>For the team</h2>
              <p>{account.notes}</p>
            </section>
          )}
        </aside>
      </div>
    </div>
  );
}
