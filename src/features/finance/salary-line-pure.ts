/**
 * An owner sees the jobs as a list and one total for all salaries; what each job costs stays
 * with our team. Everything an owner reads passes through here: bills, statements, their PDFs.
 */

/** Expense types and cost categories that are somebody's pay, also "(shared)" and "(pool)". */
export const isSalary = (category: string) => /^(staff_allocation|salar(y|ies)|payroll|wages)\b/i.test(category);

/** "Cleaner" and "Cleaner 2" are one job with two people. */
export function countJobs(names: string[]): { job: string; people: number }[] {
  const jobs = new Map<string, number>();
  for (const name of names) {
    const job = name.replace(/ \d+$/, "");
    jobs.set(job, (jobs.get(job) ?? 0) + 1);
  }
  return [...jobs].map(([job, people]) => ({ job, people }));
}
export const jobsInWords = (names: string[]) => countJobs(names).map(({ job, people }) => (people > 1 ? `${job} × ${people}` : job)).join(", ");

/** The payroll writes "Payroll · name · job · month". The name does not go to owners either. */
const whoIn = (description: string) => /(?:Payroll|THR) · (.+ · ([^·]+)) · [^·]+$/.exec(description);

/** Puts all salaries of a statement into its first salary line. The sum of the lines stays the same. */
export function salariesAsOneLine<K extends string, T extends { category: string; description: string } & Record<K, bigint>>(lines: T[], amount: K): T[] {
  const pay = lines.filter((l) => isSalary(l.category));
  if (pay.length === 0) return lines;
  // Salary and THR of one person in the same month are one person.
  const people = new Map<string, string>();
  for (const l of pay) {
    const who = whoIn(l.description);
    if (who) people.set(who[1]!, who[2]!.trim());
  }
  const done = pay.length === 1 && /^Salaries(: |$)/.test(pay[0]!.description);
  const description = done ? pay[0]!.description : people.size > 0 ? `Salaries: ${jobsInWords([...people.values()])}` : "Salaries";
  const one = { ...pay[0]!, category: "staff_allocation", description, [amount]: pay.reduce((s, l) => s + l[amount], 0n) } as T;
  return lines.flatMap((l) => (l === pay[0] ? [one] : pay.includes(l) ? [] : [l]));
}
