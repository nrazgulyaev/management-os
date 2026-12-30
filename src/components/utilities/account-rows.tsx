import Link from "next/link";
import { StateDot, VillaThumb, type Tone } from "@/components/dashboard/work-page";
import type { AccountNow } from "@/features/utilities/overview";
import { amountSaid, hasMeter, kindName, readSaid, usedMore } from "@/features/utilities/words";
import { monthName } from "@/features/finance/month-pure";
import { formatMoneyMinor } from "@/lib/money";

/** The worst thing about an account in a few words; null when all is well. */
export function accountTrouble(a: AccountNow): { label: string; tone: Tone; why: string; rank: number } | null {
  const left = a.balanceMinor === null ? "" : `${formatMoneyMinor(a.balanceMinor, a.currency)} left`;
  if (a.balance === "critical") return { label: "Almost empty", tone: "danger", why: left, rank: 0 };
  if (a.balance === "low") return { label: "Running low", tone: "warn", why: left, rank: 1 };
  if (a.jump) return { label: usedMore(a.jump), tone: a.jump.severity === "danger" ? "danger" : "warn", why: `In ${monthName(a.jump.month).split(" ")[0]} it jumped up`, rank: a.jump.severity === "danger" ? 0 : 2 };
  if (a.stale) return { label: a.readAt ? "Not read lately" : "Never read", tone: "warn", why: a.readAt ? readSaid(a.readAt) : "Write down the first figure", rank: 3 };
  return null;
}

export function AccountRows({ accounts, photos, trouble = false }: { accounts: AccountNow[]; photos: Record<string, string>; trouble?: boolean }) {
  return (
    <ul className="stays repairs svc-jobs">
      {accounts.map((a) => {
        const bad = accountTrouble(a);
        const shows = a.tokenMeter && a.balanceMinor !== null ? `${formatMoneyMinor(a.balanceMinor, a.currency)} left` : a.meterValue !== null ? amountSaid(a.meterValue, a.utilityType) : null;
        return (
          <li key={a.id}>
            <VillaThumb url={a.villaId ? photos[a.villaId] : undefined} code={a.villaCode ?? "All"} />
            <div className="who">
              <Link href={`/dashboard/utilities/accounts/${a.id}`}>{trouble ? `${kindName(a.utilityType)}, ${a.place}` : a.place}</Link>
              <small>{[a.providerName, a.accountNumber, a.tokenMeter && "prepaid"].filter(Boolean).join(", ") || "No company written down"}</small>
            </div>
            <div className="when">
              {trouble && bad ? (
                <b>{bad.why}</b>
              ) : (
                <>
                  <b>{hasMeter(a) ? (shows ?? "No reading yet") : a.averageMonthlyCostMinor === null ? "No usual cost" : `${formatMoneyMinor(a.averageMonthlyCostMinor, a.currency)} a month`}</b>
                  <small>{[hasMeter(a) && a.readAt && readSaid(a.readAt), hasMeter(a) && a.averageMonthlyCostMinor !== null && `${formatMoneyMinor(a.averageMonthlyCostMinor, a.currency)} a month`].filter(Boolean).join(", ")}</small>
                </>
              )}
            </div>
            <StateDot tone={bad?.tone ?? "ok"}>{bad?.label ?? "All well"}</StateDot>
          </li>
        );
      })}
    </ul>
  );
}
