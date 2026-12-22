/**
 * Quarterly investor update — pure logic (no DB, no server imports).
 *
 * The facts block is the ONLY source of numbers. Text is rendered from it by
 * deterministic per-language templates; AI polish is accepted only if every
 * number it emits already appears in the template text.
 */

export const UPDATE_LANGS = ["en", "ru", "id"] as const;
export type UpdateLang = (typeof UPDATE_LANGS)[number];
export const LANG_LABEL: Record<UpdateLang, string> = { en: "English", ru: "Русский", id: "Bahasa Indonesia" };

export type UpdateStatus = "draft" | "edited" | "approved" | "sent";

export function normalizeLang(v: string | null | undefined): UpdateLang {
  return v === "ru" || v === "id" ? v : "en";
}

// ---------------------------------------------------------------------------
// Period
// ---------------------------------------------------------------------------
export interface Period {
  year: number;
  quarter: number;
  label: string;
  start: string; // YYYY-MM-DD
  end: string; // YYYY-MM-DD inclusive
}

export function quarterPeriod(year: number, quarter: number): Period {
  if (!Number.isInteger(year) || year < 2000 || year > 2100) throw new Error("Invalid year");
  if (!Number.isInteger(quarter) || quarter < 1 || quarter > 4) throw new Error("Invalid quarter");
  const sm = (quarter - 1) * 3;
  const start = new Date(Date.UTC(year, sm, 1));
  const end = new Date(Date.UTC(year, sm + 3, 0));
  return { year, quarter, label: `Q${quarter} ${year}`, start: start.toISOString().slice(0, 10), end: end.toISOString().slice(0, 10) };
}

/** The most recently COMPLETED quarter relative to `now` (UTC). */
export function lastCompletedQuarter(now: Date): { year: number; quarter: number } {
  const q = Math.floor(now.getUTCMonth() / 3) + 1;
  return q === 1 ? { year: now.getUTCFullYear() - 1, quarter: 4 } : { year: now.getUTCFullYear(), quarter: q - 1 };
}

// ---------------------------------------------------------------------------
// Facts
// ---------------------------------------------------------------------------
export interface UpdateFacts {
  v: 1;
  projectName: string;
  projectStatus: string;
  handoverTarget: string | null;
  period: Period;
  generatedAt: string;
  milestones: {
    total: number;
    done: number;
    inProgress: number;
    atRisk: number;
    overdue: number;
    completedInPeriod: { name: string; date: string }[];
    upcoming: { name: string; date: string; status: string }[];
    overdueList: { name: string; date: string }[];
  };
  budget: { budgetedMinor: number; spentToDateMinor: number; spentInPeriodMinor: number };
  sales: {
    totalUnits: number;
    signedInPeriod: number;
    signedValueInPeriodMinor: number;
    signedTotal: number;
    signedValueTotalMinor: number;
    receiptsInPeriodMinor: number;
    activeReservations: number;
  };
  capital: {
    committedMinor: number;
    receivedInPeriodMinor: number;
    receivedToDateMinor: number;
    outstandingCount: number;
    outstandingMinor: number;
    distributionsInPeriodCount: number;
    distributionsInPeriodMinor: number;
    distributionsToDateMinor: number;
  };
  risks: { openCount: number; top: { title: string; score: number; mitigation: string | null }[] };
  decisions: { title: string; date: string }[];
}

export const usd = (minor: number): string => `$${Math.round(minor / 100).toLocaleString("en-US")}`;

/** Source-facts block shown next to the text: label + value, no prose. */
export function factsLines(f: UpdateFacts): { label: string; value: string }[] {
  const out: { label: string; value: string }[] = [];
  const p = f.period;
  out.push({ label: "Period", value: `${p.label} (${p.start} to ${p.end})` });
  out.push({ label: "Project status", value: f.projectStatus });
  if (f.handoverTarget) out.push({ label: "Target handover", value: f.handoverTarget });
  const m = f.milestones;
  out.push({ label: "Milestones", value: `${m.done}/${m.total} done, ${m.inProgress} in progress, ${m.atRisk} at risk, ${m.overdue} overdue` });
  for (const x of m.completedInPeriod) out.push({ label: "Milestone completed", value: `${x.name} (${x.date})` });
  for (const x of m.upcoming) out.push({ label: "Upcoming milestone", value: `${x.name} (${x.date})` });
  for (const x of m.overdueList) out.push({ label: "Overdue milestone", value: `${x.name} (due ${x.date})` });
  out.push({ label: "Budget (active lines)", value: usd(f.budget.budgetedMinor) });
  out.push({ label: "Spent to period end", value: usd(f.budget.spentToDateMinor) });
  out.push({ label: "Spent in period", value: usd(f.budget.spentInPeriodMinor) });
  const s = f.sales;
  out.push({ label: "Units in project", value: String(s.totalUnits) });
  out.push({ label: "Contracts signed in period", value: `${s.signedInPeriod} (${usd(s.signedValueInPeriodMinor)})` });
  out.push({ label: "Contracts signed to date", value: `${s.signedTotal} (${usd(s.signedValueTotalMinor)})` });
  out.push({ label: "Buyer receipts in period", value: usd(s.receiptsInPeriodMinor) });
  out.push({ label: "Active reservations (at generation)", value: String(s.activeReservations) });
  const c = f.capital;
  out.push({ label: "Capital committed", value: usd(c.committedMinor) });
  out.push({ label: "Capital received in period", value: usd(c.receivedInPeriodMinor) });
  out.push({ label: "Capital received to period end", value: usd(c.receivedToDateMinor) });
  out.push({ label: "Capital calls outstanding (at generation)", value: `${c.outstandingCount} (${usd(c.outstandingMinor)})` });
  out.push({ label: "Distributions in period", value: `${c.distributionsInPeriodCount} (${usd(c.distributionsInPeriodMinor)})` });
  out.push({ label: "Distributions to period end", value: usd(c.distributionsToDateMinor) });
  out.push({ label: "Open risks (at generation)", value: String(f.risks.openCount) });
  for (const r of f.risks.top) out.push({ label: "Risk", value: `${r.title} (score ${r.score})` });
  for (const d of f.decisions) out.push({ label: "Decision", value: `${d.title} (${d.date})` });
  return out;
}

// ---------------------------------------------------------------------------
// Template rendering (deterministic)
// ---------------------------------------------------------------------------
interface Dict {
  title: (project: string, period: string) => string;
  hello: string;
  progress: string;
  noMilestones: string;
  msSummary: (done: number, total: number, ip: number, risk: number, over: number) => string;
  msDone: string;
  msNext: string;
  msOver: string;
  handover: (d: string) => string;
  budget: string;
  noBudget: string;
  budgetLine: (b: string, s: string, p: string) => string;
  budgetNoBase: (s: string, p: string) => string;
  sales: string;
  salesLine: (n: number, v: string, tn: number, tv: string, units: number) => string;
  receipts: (r: string) => string;
  reservations: (n: number) => string;
  noSales: string;
  capital: string;
  capLine: (committed: string, rp: string, rt: string) => string;
  capOut: (n: number, v: string) => string;
  dist: (n: number, v: string, total: string) => string;
  noDist: (total: string) => string;
  risks: string;
  riskLine: (title: string, score: number) => string;
  noRisks: string;
  decisions: string;
  close: string;
  sign: string;
}

const EN: Dict = {
  title: (p, per) => `${p} — ${per} investor update`,
  hello: "Dear investor,",
  progress: "Construction and milestones",
  noMilestones: "No milestones are recorded for this project yet.",
  msSummary: (d, t, ip, r, o) => `${d} of ${t} milestones are complete, ${ip} in progress, ${r} flagged at risk and ${o} overdue.`,
  msDone: "Completed this quarter:",
  msNext: "Coming up:",
  msOver: "Overdue:",
  handover: (d) => `Target handover date: ${d}.`,
  budget: "Budget and spend",
  noBudget: "No budget has been set up for this project yet.",
  budgetLine: (b, s, p) => `Active budget is ${b}. Spend to the end of the quarter is ${s}, of which ${p} was spent during the quarter.`,
  budgetNoBase: (s, p) => `Spend to the end of the quarter is ${s}, of which ${p} was spent during the quarter. No budget is set up to compare against.`,
  sales: "Sales",
  salesLine: (n, v, tn, tv, u) => `${n} contracts were signed this quarter (${v}). In total ${tn} of ${u} units are contracted (${tv}).`,
  receipts: (r) => `Buyer payments received this quarter: ${r}.`,
  reservations: (n) => `Active reservations at the time of writing: ${n}.`,
  noSales: "No contracts were signed this quarter.",
  capital: "Capital",
  capLine: (c, rp, rt) => `Total commitments: ${c}. Capital received this quarter: ${rp}; received to the end of the quarter: ${rt}.`,
  capOut: (n, v) => `Capital calls still outstanding: ${n} (${v}).`,
  dist: (n, v, t) => `${n} distribution(s) were declared this quarter, totalling ${v}. Distributions declared to the end of the quarter: ${t}.`,
  noDist: (t) => `No distributions were declared this quarter. Distributions declared to the end of the quarter: ${t}.`,
  risks: "Key risks and decisions",
  riskLine: (t, s) => `${t} (risk score ${s})`,
  noRisks: "No open risks are recorded for this project.",
  decisions: "Decisions recorded this quarter:",
  close: "Please reply to this message or contact our team with any questions.",
  sign: "The Arconique team",
};

const RU: Dict = {
  title: (p, per) => `${p} — обновление для инвесторов, ${per}`,
  hello: "Уважаемый инвестор,",
  progress: "Строительство и этапы",
  noMilestones: "По этому проекту пока не заведено ни одного этапа.",
  msSummary: (d, t, ip, r, o) => `Завершено этапов: ${d} из ${t}; в работе: ${ip}; под риском: ${r}; просрочено: ${o}.`,
  msDone: "Завершено в этом квартале:",
  msNext: "Ближайшие этапы:",
  msOver: "Просрочено:",
  handover: (d) => `Плановая дата передачи: ${d}.`,
  budget: "Бюджет и расходы",
  noBudget: "Для этого проекта пока не задан бюджет.",
  budgetLine: (b, s, p) => `Действующий бюджет — ${b}. Расходы на конец квартала — ${s}, из них за квартал — ${p}.`,
  budgetNoBase: (s, p) => `Расходы на конец квартала — ${s}, из них за квартал — ${p}. Бюджет для сравнения не задан.`,
  sales: "Продажи",
  salesLine: (n, v, tn, tv, u) => `За квартал подписано договоров: ${n} (${v}). Всего законтрактовано ${tn} из ${u} объектов (${tv}).`,
  receipts: (r) => `Платежи покупателей за квартал: ${r}.`,
  reservations: (n) => `Активных бронирований на момент подготовки: ${n}.`,
  noSales: "За квартал договоры не подписывались.",
  capital: "Капитал",
  capLine: (c, rp, rt) => `Общий объём обязательств: ${c}. Получено капитала за квартал: ${rp}; на конец квартала всего: ${rt}.`,
  capOut: (n, v) => `Неоплаченных запросов капитала: ${n} (${v}).`,
  dist: (n, v, t) => `За квартал объявлено распределений: ${n} на сумму ${v}. Всего объявлено на конец квартала: ${t}.`,
  noDist: (t) => `За квартал распределения не объявлялись. Всего объявлено на конец квартала: ${t}.`,
  risks: "Ключевые риски и решения",
  riskLine: (t, s) => `${t} (оценка риска ${s})`,
  noRisks: "Открытых рисков по проекту не зарегистрировано.",
  decisions: "Решения, принятые в квартале:",
  close: "Если у вас есть вопросы, ответьте на это сообщение или свяжитесь с нашей командой.",
  sign: "Команда Arconique",
};

const ID: Dict = {
  title: (p, per) => `${p} — pembaruan investor ${per}`,
  hello: "Investor yang terhormat,",
  progress: "Konstruksi dan tonggak proyek",
  noMilestones: "Belum ada tonggak proyek yang dicatat untuk proyek ini.",
  msSummary: (d, t, ip, r, o) => `${d} dari ${t} tonggak selesai, ${ip} sedang berjalan, ${r} ditandai berisiko, dan ${o} terlambat.`,
  msDone: "Selesai pada kuartal ini:",
  msNext: "Akan datang:",
  msOver: "Terlambat:",
  handover: (d) => `Target serah terima: ${d}.`,
  budget: "Anggaran dan pengeluaran",
  noBudget: "Belum ada anggaran yang diatur untuk proyek ini.",
  budgetLine: (b, s, p) => `Anggaran aktif sebesar ${b}. Pengeluaran hingga akhir kuartal sebesar ${s}, di mana ${p} dikeluarkan selama kuartal ini.`,
  budgetNoBase: (s, p) => `Pengeluaran hingga akhir kuartal sebesar ${s}, di mana ${p} dikeluarkan selama kuartal ini. Belum ada anggaran sebagai pembanding.`,
  sales: "Penjualan",
  salesLine: (n, v, tn, tv, u) => `${n} kontrak ditandatangani pada kuartal ini (${v}). Secara total ${tn} dari ${u} unit telah dikontrakkan (${tv}).`,
  receipts: (r) => `Pembayaran pembeli yang diterima pada kuartal ini: ${r}.`,
  reservations: (n) => `Reservasi aktif saat laporan ini disusun: ${n}.`,
  noSales: "Tidak ada kontrak yang ditandatangani pada kuartal ini.",
  capital: "Modal",
  capLine: (c, rp, rt) => `Total komitmen: ${c}. Modal diterima pada kuartal ini: ${rp}; diterima hingga akhir kuartal: ${rt}.`,
  capOut: (n, v) => `Panggilan modal yang masih terutang: ${n} (${v}).`,
  dist: (n, v, t) => `${n} distribusi diumumkan pada kuartal ini dengan total ${v}. Distribusi yang diumumkan hingga akhir kuartal: ${t}.`,
  noDist: (t) => `Tidak ada distribusi yang diumumkan pada kuartal ini. Distribusi yang diumumkan hingga akhir kuartal: ${t}.`,
  risks: "Risiko utama dan keputusan",
  riskLine: (t, s) => `${t} (skor risiko ${s})`,
  noRisks: "Tidak ada risiko terbuka yang tercatat untuk proyek ini.",
  decisions: "Keputusan yang dicatat pada kuartal ini:",
  close: "Silakan membalas pesan ini atau menghubungi tim kami jika ada pertanyaan.",
  sign: "Tim Arconique",
};

const DICTS: Record<UpdateLang, Dict> = { en: EN, ru: RU, id: ID };

export interface UpdateText {
  title: string;
  body: string;
}

export function renderUpdate(f: UpdateFacts, lang: UpdateLang, brandName = "Arconique"): UpdateText {
  const d = DICTS[lang];
  const L: string[] = [d.hello, ""];
  const m = f.milestones;

  L.push(d.progress.toUpperCase());
  if (m.total === 0) L.push(d.noMilestones);
  else {
    L.push(d.msSummary(m.done, m.total, m.inProgress, m.atRisk, m.overdue));
    if (m.completedInPeriod.length) {
      L.push(d.msDone);
      for (const x of m.completedInPeriod) L.push(`- ${x.name} (${x.date})`);
    }
    if (m.overdueList.length) {
      L.push(d.msOver);
      for (const x of m.overdueList) L.push(`- ${x.name} (${x.date})`);
    }
    if (m.upcoming.length) {
      L.push(d.msNext);
      for (const x of m.upcoming) L.push(`- ${x.name} (${x.date})`);
    }
  }
  if (f.handoverTarget) L.push(d.handover(f.handoverTarget));
  L.push("");

  L.push(d.budget.toUpperCase());
  const b = f.budget;
  if (b.budgetedMinor <= 0 && b.spentToDateMinor <= 0) L.push(d.noBudget);
  else if (b.budgetedMinor <= 0) L.push(d.budgetNoBase(usd(b.spentToDateMinor), usd(b.spentInPeriodMinor)));
  else L.push(d.budgetLine(usd(b.budgetedMinor), usd(b.spentToDateMinor), usd(b.spentInPeriodMinor)));
  L.push("");

  L.push(d.sales.toUpperCase());
  const s = f.sales;
  if (s.signedInPeriod === 0 && s.signedTotal === 0 && s.receiptsInPeriodMinor === 0) L.push(d.noSales);
  else {
    if (s.signedInPeriod === 0) L.push(d.noSales);
    L.push(d.salesLine(s.signedInPeriod, usd(s.signedValueInPeriodMinor), s.signedTotal, usd(s.signedValueTotalMinor), s.totalUnits));
    L.push(d.receipts(usd(s.receiptsInPeriodMinor)));
  }
  L.push(d.reservations(s.activeReservations));
  L.push("");

  L.push(d.capital.toUpperCase());
  const c = f.capital;
  L.push(d.capLine(usd(c.committedMinor), usd(c.receivedInPeriodMinor), usd(c.receivedToDateMinor)));
  if (c.outstandingCount > 0) L.push(d.capOut(c.outstandingCount, usd(c.outstandingMinor)));
  if (c.distributionsInPeriodCount > 0) L.push(d.dist(c.distributionsInPeriodCount, usd(c.distributionsInPeriodMinor), usd(c.distributionsToDateMinor)));
  else L.push(d.noDist(usd(c.distributionsToDateMinor)));
  L.push("");

  L.push(d.risks.toUpperCase());
  if (f.risks.top.length === 0) L.push(d.noRisks);
  else for (const r of f.risks.top) L.push(`- ${d.riskLine(r.title, r.score)}`);
  if (f.decisions.length) {
    L.push(d.decisions);
    for (const x of f.decisions) L.push(`- ${x.title} (${x.date})`);
  }
  L.push("", d.close, "", d.sign.replace("Arconique", brandName));

  return { title: d.title(f.projectName, f.period.label), body: L.join("\n") };
}

export function renderAll(f: UpdateFacts, brandName?: string): Record<UpdateLang, UpdateText> {
  return { en: renderUpdate(f, "en", brandName), ru: renderUpdate(f, "ru", brandName), id: renderUpdate(f, "id", brandName) };
}

// ---------------------------------------------------------------------------
// AI polish guard: never accept numbers that are not in the source text
// ---------------------------------------------------------------------------
export function numberTokens(text: string): string[] {
  const withoutListMarkers = text.replace(/^\s*\d+[.)]\s+/gm, "");
  const raw = withoutListMarkers.match(/\d[\d,]*(?:\.\d+)?/g) ?? [];
  return raw.map((t) => t.replace(/,/g, "").replace(/\.$/, ""));
}

/** Numbers in `candidate` that do not occur in `source`. */
export function unknownNumbers(candidate: string, source: string): string[] {
  const known = new Set(numberTokens(source));
  return [...new Set(numberTokens(candidate).filter((t) => !known.has(t)))];
}

// ---------------------------------------------------------------------------
// Workflow
// ---------------------------------------------------------------------------
export function canEdit(status: UpdateStatus): boolean {
  return status !== "sent";
}
export function canApprove(status: UpdateStatus): boolean {
  return status === "draft" || status === "edited";
}
export function canSend(status: UpdateStatus): boolean {
  return status === "approved";
}
export const STATUS_LABEL: Record<UpdateStatus, string> = { draft: "Draft", edited: "Edited", approved: "Approved", sent: "Sent" };

export function validateBodies(b: unknown): b is Record<UpdateLang, UpdateText> {
  if (!b || typeof b !== "object") return false;
  return UPDATE_LANGS.every((l) => {
    const x = (b as Record<string, unknown>)[l] as Partial<UpdateText> | undefined;
    return !!x && typeof x.title === "string" && typeof x.body === "string";
  });
}

export function emailBodyToHtml(text: string): string {
  const esc = text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  return `<div style="font-family:-apple-system,Segoe UI,Roboto,sans-serif;font-size:15px;line-height:1.55;color:#1a1a1a">${esc.replace(/\n/g, "<br>")}</div>`;
}

// ---------------------------------------------------------------------------
// Pre-call brief: rule-based talking points
// ---------------------------------------------------------------------------
export interface BriefInputs {
  overdueCalls: { projectName: string; drawdownNumber: number; amountMinor: number; daysOverdue: number }[];
  dueSoonCalls: { projectName: string; drawdownNumber: number; amountMinor: number; dueDate: string; daysUntil: number }[];
  lastDistribution: { projectName: string | null; amountMinor: number; date: string; daysAgo: number } | null;
  openRequests: { code: string; type: string; submittedAt: string; daysOpen: number }[];
  kycStatus: string;
  unreadUpdates: { title: string; sentAt: string }[];
}

export function buildTalkingPoints(i: BriefInputs): string[] {
  const pts: string[] = [];
  const oldest = [...i.overdueCalls].sort((a, b) => b.daysOverdue - a.daysOverdue)[0];
  if (oldest) {
    const total = i.overdueCalls.reduce((s, c) => s + c.amountMinor, 0);
    pts.push(
      `Capital call #${oldest.drawdownNumber} for ${oldest.projectName} is ${oldest.daysOverdue} days overdue` +
        (i.overdueCalls.length > 1 ? ` (${i.overdueCalls.length} overdue calls, ${usd(total)} in total)` : ` (${usd(oldest.amountMinor)})`) +
        " — ask when funds will arrive.",
    );
  }
  if (i.openRequests.length) {
    const o = [...i.openRequests].sort((a, b) => b.daysOpen - a.daysOpen)[0];
    pts.push(`${i.openRequests.length} portal request(s) still open; oldest is ${o.code} (${o.type}), waiting ${o.daysOpen} days — resolve or give a status.`);
  }
  if (i.lastDistribution && i.lastDistribution.daysAgo <= 90) {
    const d = i.lastDistribution;
    pts.push(`A distribution of ${usd(d.amountMinor)}${d.projectName ? ` from ${d.projectName}` : ""} was paid on ${d.date} — confirm they received it and ask about reinvesting.`);
  }
  const soon = [...i.dueSoonCalls].sort((a, b) => a.daysUntil - b.daysUntil)[0];
  if (soon) pts.push(`Capital call #${soon.drawdownNumber} for ${soon.projectName} (${usd(soon.amountMinor)}) is due ${soon.dueDate} — confirm they are ready.`);
  if (i.kycStatus !== "approved") pts.push(`KYC status is "${i.kycStatus.replace(/_/g, " ")}" — ask for the missing verification documents.`);
  if (i.unreadUpdates.length) pts.push(`Quarterly update "${i.unreadUpdates[0].title}" (sent ${i.unreadUpdates[0].sentAt}) has not been opened in the portal yet — walk them through it.`);
  return pts.slice(0, 3);
}

export function daysBetween(fromIso: string, toIso: string): number {
  return Math.floor((Date.parse(toIso.slice(0, 10)) - Date.parse(fromIso.slice(0, 10))) / 86_400_000);
}
