/** Week arithmetic and the fixed texts of the owner's weekly summary. No AI, no database. */

export const LANGUAGES = ["en", "id", "ru"] as const;
export type Language = (typeof LANGUAGES)[number];
export const LANGUAGE_NAMES: Record<Language, string> = { en: "English", id: "Bahasa Indonesia", ru: "Русский" };
export const languageOf = (v: string | null | undefined): Language => LANGUAGES.find((l) => l === v) ?? "en";

export const addDays = (date: string, n: number): string => new Date(Date.parse(`${date}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/** Monday of the last full Monday-to-Sunday week before `today`. */
export function lastWeekStart(today: string): string {
  const sinceMonday = (new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7;
  return addDays(today, -sinceMonday - 7);
}

export interface MonthSegment {
  monthStart: string;
  monthEnd: string;
  from: string;
  to: string;
}

/** A week in one piece per calendar month it touches: statements are monthly. */
export function monthSegments(weekStart: string): MonthSegment[] {
  const weekEnd = addDays(weekStart, 6);
  return [...new Set([weekStart.slice(0, 7), weekEnd.slice(0, 7)])].map((month) => {
    const [y, m] = month.split("-").map(Number);
    const monthStart = `${month}-01`;
    const monthEnd = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
    return { monthStart, monthEnd, from: weekStart > monthStart ? weekStart : monthStart, to: weekEnd < monthEnd ? weekEnd : monthEnd };
  });
}

export interface WeeklyContent {
  weekStart: string;
  weekEnd: string;
  /** Minor units as strings. One entry per statement currency. */
  money: Array<{ currency: string; grossMinor: string; netMinor: string }>;
  nights: number;
  availableNights: number;
  arrivals: Array<{ villa: string; checkIn: string; nights: number }>;
  works: Array<{ villa: string; cleanings: number; repairsDone: number; repairsOpen: number }>;
}

const LOCALES: Record<Language, string> = { en: "en-GB", id: "id-ID", ru: "ru-RU" };

export const formatMoney = (minor: string, currency: string, lang: Language): string =>
  new Intl.NumberFormat(LOCALES[lang], { style: "currency", currency }).format(Number(minor) / 100);
export const formatDay = (date: string, lang: Language): string =>
  new Intl.DateTimeFormat(LOCALES[lang], { day: "numeric", month: "long", timeZone: "UTC" }).format(new Date(`${date}T00:00:00Z`));

const TEXT = {
  en: {
    subject: "Your week: {from} – {to}",
    hello: "Hello {name},",
    intro: "Here is your week, {from} – {to}.",
    gross: "Booking income (your share)",
    net: "Left for you after costs, tax and fees",
    note: "Counted the same way as your monthly statement, which is the final figure.",
    occupancy: "Occupancy: {pct}% ({nights} of {available} nights)",
    arrivals: "Arrivals in the next 14 days",
    noArrivals: "No arrivals booked in the next 14 days.",
    arrival: "{date}: {villa}, nights: {nights}",
    works: "Work at your villas",
    noWorks: "No cleaning or repairs to report.",
    work: "{villa}: cleanings {cleanings}, repairs finished {done}, repairs open {open}",
    bye: "You can turn this summary off or change its language in your settings.",
  },
  id: {
    subject: "Minggu Anda: {from} – {to}",
    hello: "Halo {name},",
    intro: "Berikut ringkasan minggu Anda, {from} – {to}.",
    gross: "Pendapatan pemesanan (bagian Anda)",
    net: "Sisa untuk Anda setelah biaya, pajak, dan komisi",
    note: "Dihitung dengan cara yang sama seperti laporan bulanan Anda, yang merupakan angka final.",
    occupancy: "Tingkat hunian: {pct}% ({nights} dari {available} malam)",
    arrivals: "Kedatangan dalam 14 hari ke depan",
    noArrivals: "Belum ada kedatangan dalam 14 hari ke depan.",
    arrival: "{date}: {villa}, jumlah malam: {nights}",
    works: "Pekerjaan di vila Anda",
    noWorks: "Tidak ada pembersihan atau perbaikan untuk dilaporkan.",
    work: "{villa}: pembersihan {cleanings}, perbaikan selesai {done}, perbaikan terbuka {open}",
    bye: "Anda dapat mematikan ringkasan ini atau mengganti bahasanya di pengaturan.",
  },
  ru: {
    subject: "Ваша неделя: {from} – {to}",
    hello: "Здравствуйте, {name}!",
    intro: "Итоги недели {from} – {to}.",
    gross: "Доход от бронирований (ваша доля)",
    net: "Остаётся вам после расходов, налога и комиссии",
    note: "Считается так же, как в отчёте за месяц; окончательные суммы — в нём.",
    occupancy: "Загрузка: {pct}% (ночей занято: {nights} из {available})",
    arrivals: "Заезды в ближайшие 14 дней",
    noArrivals: "В ближайшие 14 дней заездов нет.",
    arrival: "{date}: {villa}, ночей: {nights}",
    works: "Работы на ваших виллах",
    noWorks: "Уборок и ремонтов за неделю нет.",
    work: "{villa}: уборок {cleanings}, ремонтов завершено {done}, открыто {open}",
    bye: "Эту сводку можно отключить или сменить её язык в настройках.",
  },
} satisfies Record<Language, Record<string, string>>;

const fill = (t: string, v: Record<string, string | number>) => t.replace(/\{(\w+)\}/g, (_, k: string) => String(v[k] ?? ""));
const escapeHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const occupancyPct = (c: WeeklyContent) => (c.availableNights ? Math.round((c.nights / c.availableNights) * 100) : 0);
const moneyList = (c: WeeklyContent, key: "grossMinor" | "netMinor", lang: Language) =>
  c.money.length ? c.money.map((m) => formatMoney(m[key], m.currency, lang)).join(" + ") : "—";

export function renderWeekly(content: WeeklyContent, lang: Language, ownerName: string, brand: string): { subject: string; text: string; html: string } {
  const t = TEXT[lang];
  const week = { from: formatDay(content.weekStart, lang), to: formatDay(content.weekEnd, lang) };
  const text = [
    fill(t.hello, { name: ownerName }),
    fill(t.intro, week),
    "",
    `${t.gross}: ${moneyList(content, "grossMinor", lang)}`,
    `${t.net}: ${moneyList(content, "netMinor", lang)}`,
    t.note,
    "",
    fill(t.occupancy, { pct: occupancyPct(content), nights: content.nights, available: content.availableNights }),
    "",
    t.arrivals,
    ...(content.arrivals.length ? content.arrivals.map((a) => fill(t.arrival, { date: formatDay(a.checkIn, lang), villa: a.villa, nights: a.nights })) : [t.noArrivals]),
    "",
    t.works,
    ...(content.works.length ? content.works.map((w) => fill(t.work, { villa: w.villa, cleanings: w.cleanings, done: w.repairsDone, open: w.repairsOpen })) : [t.noWorks]),
    "",
    t.bye,
    brand,
  ].join("\n");
  return {
    subject: fill(t.subject, week),
    text,
    html: `<div style="font-family:sans-serif;font-size:15px;line-height:1.55">${escapeHtml(text).replace(/\n/g, "<br>")}</div>`,
  };
}

/** The values of the approved WhatsApp template, in its order {{1}} … {{5}}. */
export function whatsappVariables(content: WeeklyContent, lang: Language): Record<string, string> {
  return {
    "1": `${formatDay(content.weekStart, lang)} – ${formatDay(content.weekEnd, lang)}`,
    "2": moneyList(content, "grossMinor", lang),
    "3": moneyList(content, "netMinor", lang),
    "4": `${occupancyPct(content)}%`,
    "5": String(content.arrivals.length),
  };
}

export const whatsappTemplateCode = (lang: Language) => `owner_weekly_summary_${lang}`;
