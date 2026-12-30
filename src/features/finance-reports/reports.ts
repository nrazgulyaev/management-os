import "server-only";
import { BEARERS, expenseTypeName } from "@/features/expenses/expense-types";
import { listExpenses } from "@/features/expenses/queries";
import { listOwnerStatements, listPayoutLines, listRevenueLines } from "@/features/finance/services";
import { HOLDINGS, ORIGINS, RULE_BASES, dueState, leftOf, paidOf, rulesOf, splitRows, splitTotals } from "@/features/owner-taxes/pure";
import { listTaxDues, ownersWithTerms, splitStatements } from "@/features/owner-taxes/queries";
import { isStatementCancelled } from "@/components/finance/statement-words";
import { humanize } from "@/lib/display";
import { baliDate } from "@/lib/stay-dates";
import type { Period } from "./period-pure";

/** Amounts are minor units; the file writer turns them into numbers. */
export type Cell = string | number | bigint | null;
export interface Report {
  columns: string[];
  rows: Cell[][];
  /** The figure for the page: amounts, one currency per item. */
  totals: { amountMinor: bigint; currency: string }[];
}

const yes = (v: boolean | null) => (v === null ? "" : v ? "yes" : "no");

export const REPORTS = {
  split: {
    title: "Owners and us",
    about: "Income of each villa and who got what: owner, us, platforms, costs, taxes",
    figure: "to owners",
    href: "/dashboard/finance/split",
    build: async (org: string, p: Period): Promise<Report> => {
      const rows = splitRows(await splitStatements(org, p.from, p.to));
      return {
        columns: ["Villa", "Owner", "Currency", "Income", "Booking platforms", "Costs", "Taxes", "Reserve", "Us", "Owner's share", "Paid to owner", "Statements", "Not approved yet"],
        rows: rows.map((r) => [r.villaCode ?? "All", r.ownerName, r.currency, r.incomeMinor, r.platformMinor, r.costsMinor, r.taxMinor, r.reserveMinor, r.oursMinor, r.ownerMinor, r.paidMinor, r.statements, r.drafts]),
        totals: splitTotals(rows).map((t) => ({ amountMinor: t.ownerMinor, currency: t.currency })),
      };
    },
  },
  statements: {
    title: "Owner statements",
    about: "Every statement of the period with its state",
    figure: "net",
    href: "/dashboard/finance/statements",
    build: async (_org: string, p: Period): Promise<Report> => {
      const rows = (await listOwnerStatements()).filter((s) => s.periodStart >= p.from && s.periodStart < p.to);
      return {
        columns: ["Statement", "Month", "Owner", "Villa", "State", "Currency", "Income", "Fees", "Expenses", "Taxes", "Reserve", "Our fee", "Net to owner"],
        rows: rows.map((s) => [s.statementCode, s.periodLabel, s.ownerName, s.villaCode ?? s.projectName, String(humanize(s.status)), s.currency, s.grossRevenueMinor, s.totalFeesMinor, s.totalExpensesMinor, s.totalTaxesMinor, s.totalReservesMinor, s.managementFeeMinor, s.netPayoutMinor]),
        totals: rows.filter((s) => !isStatementCancelled(s.status)).map((s) => ({ amountMinor: s.netPayoutMinor, currency: s.currency })),
      };
    },
  },
  income: {
    title: "Income",
    about: "Every line of income: rent, cleaning fees and extras",
    figure: "income",
    href: "/dashboard/finance/revenue",
    build: async (_org: string, p: Period): Promise<Report> => {
      const rows = (await listRevenueLines()).filter((r) => r.status === "posted" && r.serviceDate && r.serviceDate >= p.from && r.serviceDate < p.to);
      return {
        columns: ["Date", "Villa", "Complex", "Kind", "Description", "Currency", "Amount"],
        rows: rows.map((r) => [r.serviceDate, r.villaCode, r.projectName, String(humanize(r.revenueType)), r.description, r.currency, r.amountMinor]),
        totals: rows,
      };
    },
  },
  expenses: {
    title: "Expenses",
    about: "Every cost, its villa and who pays for it",
    figure: "spent",
    href: "/dashboard/finance/expenses",
    build: async (org: string, p: Period): Promise<Report> => {
      const rows = await listExpenses(org, p.from, p.to);
      return {
        columns: ["Date", "Villa", "Complex", "Kind", "What for", "Who pays", "Currency", "Amount"],
        rows: rows.map((r) => [r.date, r.villaCode, r.projectName, expenseTypeName(r.type), r.description, BEARERS[r.bearer], r.currency, r.amountMinor]),
        totals: rows,
      };
    },
  },
  taxes: {
    title: "Taxes",
    about: "What had to be paid, what is paid and what is left, with older debts",
    figure: "left to pay",
    href: "/dashboard/finance/taxes",
    build: async (org: string, p: Period): Promise<Report> => {
      const rows = await listTaxDues(org, p.from, p.to);
      const today = baliDate();
      const words = { late: "Overdue", soon: "Due soon", open: "Open", paid: "Paid" };
      return {
        columns: ["Tax", "Month", "Owner", "Villa", "Who pays", "Pay by", "State", "Currency", "Had to be paid", "Paid", "Left", "Payment numbers"],
        rows: rows.map((d) => [d.name, d.month, d.ownerName, d.villaCode, d.paidBy === "company" ? "We pay" : "The owner pays", d.dueOn, words[dueState(d, today)], d.currency, d.amountMinor, paidOf(d), leftOf(d), d.payments.map((x) => x.reference).filter(Boolean).join(", ")]),
        totals: rows.filter((d) => d.paidBy === "company").map((d) => ({ amountMinor: leftOf(d), currency: d.currency })),
      };
    },
  },
  payouts: {
    title: "Payouts to owners",
    about: "Money sent and planned to be sent",
    figure: "paid out",
    href: "/dashboard/finance/payouts",
    build: async (_org: string, p: Period): Promise<Report> => {
      const day = (l: { paidAt: string | null; scheduledFor: string | null }) => (l.paidAt ? baliDate(new Date(l.paidAt)) : l.scheduledFor);
      const rows = (await listPayoutLines()).filter((l) => {
        const d = day(l);
        return l.status !== "cancelled" && d !== null && d >= p.from && d < p.to;
      });
      return {
        columns: ["Owner", "State", "Planned for", "Paid on", "Reference", "Currency", "Amount"],
        rows: rows.map((l) => [l.ownerName, String(humanize(l.status)), l.scheduledFor, l.paidAt ? baliDate(new Date(l.paidAt)) : null, l.reference, l.currency, l.amountMinor]),
        totals: rows.filter((l) => l.status === "paid"),
      };
    },
  },
  owners: {
    title: "Owner schemes",
    about: "Local or foreigner, company, NPWP yes or no, taxes set. The numbers themselves are left out",
    figure: null,
    href: "/dashboard/finance/owner-terms",
    build: async (org: string, p: Period): Promise<Report> => {
      const rows = await ownersWithTerms(org);
      // The last month of the period, but never a month that has not come yet.
      const month = p.last < baliDate().slice(0, 7) ? p.last : baliDate().slice(0, 7);
      return {
        columns: ["Owner", "Villas", "Local or foreigner", "Tax resident", "Holds the villa", "Company", "Has NPWP", "Who pays the tax", "Taxes set", "Confirmed by", "Confirmed on"],
        rows: rows.map(({ terms: t, ...o }) => [
          o.name, o.villas.join(", "), t.origin && ORIGINS[t.origin], yes(t.taxResident), t.holding && HOLDINGS[t.holding], t.companyName, yes(t.hasNpwp),
          t.taxPaidBy && (t.taxPaidBy === "company" ? "We pay" : "The owner pays"), rulesOf(o.rules, month).map((r) => `${r.name} ${r.percent}% of ${RULE_BASES[r.base].toLowerCase()}`).join("; "), t.confirmedByName, t.confirmedOn,
        ]),
        totals: [],
      };
    },
  },
} as const;
export type ReportKey = keyof typeof REPORTS;
export const isReport = (key: string): key is ReportKey => Object.hasOwn(REPORTS, key);
