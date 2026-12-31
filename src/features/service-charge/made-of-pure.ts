import { expenseTypeName } from "@/features/expenses/expense-types";
import { monthName } from "@/features/finance/month-pure";
import { formatMoneyMinor } from "@/lib/money";
import { countJobs } from "@/features/finance/salary-line-pure";
import { SALARIES, type BillItem, type BillLine } from "./bill-pure";
import { UTILITY, UTILITY_KEYS, type Utility } from "./kinds";

/** What the service charge of a complex pays for, in words. The team sees every salary, the owner the jobs and one total. No I/O. */

export interface MadeOfLine {
  name: string;
  how: string;
  /** Null while no bill or month gives a figure. */
  amountMinor: bigint | null;
}
export interface MadeOf {
  groups: { title: string; lines: MadeOfLine[]; totalMinor?: bigint | null; note?: string }[];
  /** In the same monthly bill, but by what the villa itself used or ordered. */
  own: MadeOfLine[];
  /** Nobody has decided about these; owners do not see them. */
  undecided: string[];
}

export interface MadeOfInput {
  currency: string;
  items: BillItem[];
  prices: Partial<Record<Utility, bigint>>;
  cleaningsPerWeek: number;
  extraCleaningMinor: bigint | null;
  laundryKgMinor: bigint | null;
  /** Lines of bills: of one owner, or of the whole complex. */
  billed?: Pick<BillLine, "section" | "name" | "amountMinor">[];
  /** How an amount of this month came out, by the name of the line, in place of the general words. */
  worked?: Map<string, string>;
  /** Jobs without the pay of each one. */
  forOwner?: boolean;
}

/** The line of a bill for the linen of the included cleanings. */
export const BASE_LAUNDRY = "Laundry of the included cleanings";

const often = (i: BillItem) => (i.everyMonths === 1 ? "every month" : `every ${i.everyMonths} months${i.firstMonth ? `, from ${monthName(i.firstMonth)}` : ""}`);

export function madeOf(input: MadeOfInput): MadeOf {
  const { items, prices, billed = [] } = input;
  const money = (minor: bigint) => formatMoneyMinor(minor, input.currency);
  const seen = new Set<string>();
  const amount = (name: string) => {
    seen.add(name);
    const lines = billed.filter((l) => l.name === name);
    return lines.length > 0 ? lines.reduce((s, l) => s + l.amountMinor, 0n) : null;
  };
  /** Billed, but no longer in the settings, or entered by hand for the month. */
  const rest = (section: (l: { section: string }) => boolean): MadeOfLine[] =>
    [...new Set(billed.filter((l) => section(l) && !seen.has(l.name)).map((l) => l.name))].map((name) => ({ name, how: "", amountMinor: amount(name) }));
  const inside = items.filter((i) => i.charge === "included");

  const howOf = (i: BillItem, people = 1): string => {
    const parts: string[] = [];
    if (i.source === "staff") parts.push(people > 1 ? `Salaries of ${people} people with the company's contributions` : "Salary with the company's contributions");
    if (i.source === "meter") parts.push(`By the meter${prices[i.meterUtility!] ? `, ${money(prices[i.meterUtility!]!)} for a ${UTILITY[i.meterUtility!].unit}` : ""}`);
    if (i.source === "costs") parts.push(i.expenseTypes.length > 0 ? `What was spent in the month: ${i.expenseTypes.map((t) => expenseTypeName(t).toLowerCase()).join(", ")}` : "What was spent in the month on everything else the complex shares");
    if (i.source === "fixed") parts.push(i.amountMinor === null ? "A set amount" : `${money(i.amountMinor)} for the whole complex, ${often(i)}`);
    if (i.source === "per_villa") parts.push(i.amountMinor === null ? "A price for each villa" : `${money(i.amountMinor)} for each villa, ${often(i)}`);
    if (i.source === "per_ac") parts.push(i.amountMinor === null ? "A price for each air conditioner" : `${money(i.amountMinor)} for each air conditioner, ${often(i)}`);
    if (i.sharePercent < 100) parts.push(`${i.sharePercent}% is paid here, the rest elsewhere`);
    if (i.split === "equal" && i.source !== "per_villa" && i.source !== "per_ac") parts.push("Divided equally between the villas");
    return parts.join(". ");
  };
  /** Two cleaners are one line, like in the bill they carry the same name. */
  const linesOf = (list: BillItem[]): MadeOfLine[] =>
    [...new Set(list.map((i) => i.name))].map((name) => {
      const same = list.filter((i) => i.name === name);
      return { name, how: input.worked?.get(name) ?? howOf(same[0]!, same.length), amountMinor: amount(name) };
    });

  const team = inside.filter((i) => i.source === "staff");
  const people = input.forOwner
    ? {
        title: "People", totalMinor: amount(SALARIES), note: "All salaries together, with the company's contributions",
        lines: countJobs(team.map((i) => i.name)).map(({ job, people }) => ({ name: job, how: people > 1 ? `${people} people` : "", amountMinor: null })),
      }
    : { title: "People", lines: linesOf(team) };

  const cleaning: MadeOfLine[] = [];
  if (input.cleaningsPerWeek > 0) {
    cleaning.push({ name: `${input.cleaningsPerWeek} full ${input.cleaningsPerWeek === 1 ? "cleaning" : "cleanings"} a week`, how: "In every villa, with a change of linen. The work is in the salaries of the cleaners", amountMinor: null });
    cleaning.push({ name: BASE_LAUNDRY, how: `By the weight of the villa's own linen${input.laundryKgMinor ? `, ${money(input.laundryKgMinor)} a kilogram` : ""}`, amountMinor: amount(BASE_LAUNDRY) });
  }
  const groups = [
    people,
    { title: "Cleaning and linen", lines: cleaning },
    { title: "Electricity and water we share", lines: linesOf(inside.filter((i) => i.source === "meter")) },
    { title: "Repairs, materials and care", lines: linesOf(inside.filter((i) => i.source !== "staff" && i.source !== "meter")) },
    { title: "Also this month", lines: rest((l) => l.section === "service") },
  ].filter((g) => g.lines.length > 0);

  const own: MadeOfLine[] = [
    ...UTILITY_KEYS.filter((u) => prices[u]).map((u) => ({ name: `${UTILITY[u].name} of the villa`, how: `By the villa's own meter, ${money(prices[u]!)} for a ${UTILITY[u].unit}`, amountMinor: amount(UTILITY[u].name) })),
    ...(input.extraCleaningMinor === null ? [] : [{ name: "Extra cleanings", how: `Beyond the included ones, ${money(input.extraCleaningMinor)} each`, amountMinor: amount("Extra cleanings") }]),
    ...linesOf(items.filter((i) => i.charge === "extra")).map((l) => ({ ...l, how: `${l.how}. Only if the villa ordered it` })),
  ];
  own.push(...rest((l) => l.section !== "service"));
  return { groups, own, undecided: items.filter((i) => i.charge === "off").map((i) => i.name) };
}

/** Owners see the list once the salaries are in it, or once they had a bill: half a list would mislead. */
export const readyForOwners = (items: Pick<BillItem, "source" | "charge">[], hasBill: boolean) => hasBill || items.some((i) => i.source === "staff" && i.charge === "included");
