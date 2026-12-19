/**
 * os.arconique.com — product screens drawn in HTML/SVG (no screenshots),
 * modelled on the real Arconique OS dashboards (2026-12 redesign). Sample
 * data only; every screen is decorative (aria-hidden) unless it carries a
 * label, so screen readers get the surrounding copy instead.
 */
import * as React from "react";
import { trendPaths } from "@/lib/development/server/cabinets/sales-portfolio-math";
import { Window } from "./primitives";

const C = {
  ink: "#141414",
  sub: "#6F6B64",
  line: "#EEEBE5",
  inset: "#F3F1EC",
  indigo: "#3B5BDB",
  violet: "#7C5CFF",
  mint: "#12B886",
  amber: "#F59F00",
  red: "#E03131",
};

/* ---------------- atoms ---------------- */

export function MiniArea({
  values,
  w = 320,
  h = 90,
  dark = false,
  id,
}: {
  values: number[];
  w?: number;
  h?: number;
  dark?: boolean;
  id: string;
}) {
  const { line, area, points } = trendPaths(values, w, h, 8);
  const last = points[points.length - 1];
  return (
    <svg aria-hidden="true" viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" style={{ width: "100%", height: h, display: "block", overflow: "visible" }}>
      <defs>
        <linearGradient id={`${id}-f`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={dark ? "#748FFC" : C.indigo} stopOpacity={dark ? 0.4 : 0.22} />
          <stop offset="1" stopColor={dark ? "#748FFC" : C.indigo} stopOpacity="0" />
        </linearGradient>
        <linearGradient id={`${id}-s`} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor={dark ? "#748FFC" : C.indigo} />
          <stop offset="1" stopColor={dark ? "#B197FC" : C.violet} />
        </linearGradient>
      </defs>
      <path d={area} fill={`url(#${id}-f)`} />
      <path d={line} fill="none" stroke={`url(#${id}-s)`} strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
      {last ? <circle cx={last.x} cy={last.y} r={4} fill={dark ? "#B197FC" : C.violet} /> : null}
    </svg>
  );
}

export function MiniRing({
  pct,
  size = 84,
  stroke = 9,
  label,
  sub,
  dark = false,
}: {
  pct: number;
  size?: number;
  stroke?: number;
  label: string;
  sub?: string;
  dark?: boolean;
}) {
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  return (
    <div aria-hidden="true" className="relative shrink-0" style={{ width: size, height: size }}>
      <svg viewBox={`0 0 ${size} ${size}`} width={size} height={size} style={{ transform: "rotate(-90deg)" }}>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={dark ? "rgba(255,255,255,0.12)" : C.inset} strokeWidth={stroke} />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke={C.indigo}
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={`${(c * pct) / 100} ${c}`}
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className="text-[17px] font-medium leading-none">{label}</span>
        {sub ? <span className="text-[10px] mt-1" style={{ color: dark ? "rgba(255,255,255,0.6)" : C.sub }}>{sub}</span> : null}
      </div>
    </div>
  );
}

function Kpi({ label, value, delta, dark = false }: { label: string; value: string; delta?: string; dark?: boolean }) {
  return (
    <div className="rounded-[12px] p-3" style={{ background: dark ? "rgba(255,255,255,0.06)" : C.inset }}>
      <div className="text-[10.5px]" style={{ color: dark ? "rgba(255,255,255,0.6)" : C.sub }}>{label}</div>
      <div className="flex items-end justify-between gap-1 mt-1">
        <span className="text-[17px] font-medium tracking-[-0.02em] leading-none">{value}</span>
        {delta ? (
          <span className="text-[9.5px] font-medium rounded-full px-1.5 py-0.5" style={{ background: "#E3F5EC", color: "#0B7A55" }}>{delta}</span>
        ) : null}
      </div>
    </div>
  );
}

function Bar({ pct, color = C.indigo, track = C.inset, h = 6 }: { pct: number; color?: string; track?: string; h?: number }) {
  return (
    <div className="rounded-full overflow-hidden" style={{ height: h, background: track }}>
      <div className="h-full rounded-full" style={{ width: `${pct}%`, background: color }} />
    </div>
  );
}

/* ---------------- Management OS ---------------- */

const NIGHTS: ("c" | "h" | "o" | "f")[][] = [
  "ccccchhffcccco".split("") as ("c" | "h" | "o" | "f")[],
  "ffccccccffoooo".split("") as ("c" | "h" | "o" | "f")[],
  "cccffcccccchhf".split("") as ("c" | "h" | "o" | "f")[],
  "oooooffccccccc".split("") as ("c" | "h" | "o" | "f")[],
  "ccffffcccchhcc".split("") as ("c" | "h" | "o" | "f")[],
];
const NIGHT_COLOR = { c: C.indigo, h: "#A9B8F5", o: C.violet, f: C.inset };

export function NightsGridMock() {
  return (
    <div aria-hidden="true" className="flex flex-col gap-1.5">
      {NIGHTS.map((row, i) => (
        <div key={i} className="flex items-center gap-1.5">
          <span className="w-9 text-[9.5px]" style={{ color: C.sub }}>V-0{i + 1}</span>
          <div className="flex-1 grid gap-[3px]" style={{ gridTemplateColumns: "repeat(14, 1fr)" }}>
            {row.map((k, j) => (
              <span key={j} className="h-[14px] rounded-[4px]" style={{ background: NIGHT_COLOR[k] }} />
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

export function MgmtDashboardMock({ compact = false }: { compact?: boolean }) {
  return (
    <Window title="Management OS · Overview">
      <div className="p-4 flex flex-col gap-3" aria-hidden="true">
        <div className="grid grid-cols-4 gap-2">
          <Kpi label="Gross MTD" value="$184K" delta="+12%" />
          <Kpi label="Occupancy" value="78%" />
          <Kpi label="ADR" value="$412" />
          <Kpi label="Arrivals today" value="6" />
        </div>
        <div className="rounded-[12px] p-3" style={{ border: `1px solid ${C.line}` }}>
          <div className="flex justify-between text-[11px]" style={{ color: C.sub }}>
            <span>Revenue · 6 months</span>
            <span className="font-medium" style={{ color: C.ink }}>$1.02M</span>
          </div>
          <MiniArea id="mgmt-rev" values={[112, 128, 121, 149, 162, 184]} h={compact ? 64 : 84} />
        </div>
        {!compact ? (
          <div className="rounded-[12px] p-3" style={{ border: `1px solid ${C.line}` }}>
            <div className="text-[11px] mb-2" style={{ color: C.sub }}>Next 14 nights</div>
            <NightsGridMock />
          </div>
        ) : null}
      </div>
    </Window>
  );
}

export function ActivityFeedMock() {
  const items = [
    { t: "09:12", c: C.mint, what: "Villa Sora · check-in completed", who: "Front office" },
    { t: "10:40", c: C.indigo, what: "Turnover ready · Villa Kaia", who: "Housekeeping" },
    { t: "11:05", c: C.violet, what: "November statement sent to owner", who: "Finance" },
    { t: "12:30", c: C.amber, what: "Pool pump fault logged · ticket #214", who: "Maintenance" },
    { t: "13:15", c: C.mint, what: "Owner payout batch approved · 12 owners", who: "Finance" },
  ];
  return (
    <Window title="Today across your villas">
      <ul aria-hidden="true" className="m-0 p-3 list-none flex flex-col">
        {items.map((i) => (
          <li key={i.what} className="flex items-center gap-3 px-2 py-2.5" style={{ borderBottom: `1px solid ${C.line}` }}>
            <span className="text-[10.5px] w-9 shrink-0" style={{ color: C.sub }}>{i.t}</span>
            <span className="h-2 w-2 rounded-full shrink-0" style={{ background: i.c }} />
            <span className="flex-1 min-w-0 text-[12.5px] truncate">{i.what}</span>
            <span className="text-[10.5px] shrink-0" style={{ color: C.sub }}>{i.who}</span>
          </li>
        ))}
      </ul>
    </Window>
  );
}

export function OwnerPortalMock() {
  const bars = [42, 55, 48, 61, 66, 59, 72, 78, 70, 84, 92, 98];
  return (
    <Window title="Owner portal">
      <div className="p-4 flex flex-col gap-3" aria-hidden="true">
        <div className="rounded-[14px] p-4 text-white" style={{ background: "linear-gradient(135deg,#1E2440,#0F1222)" }}>
          <div className="text-[10.5px] opacity-60">Net to you · 2026</div>
          <div className="text-[26px] font-medium tracking-[-0.03em] leading-none mt-1">$61.2K</div>
          <div className="flex items-end gap-1 mt-4" style={{ height: 64 }}>
            {bars.map((b, i) => (
              <span
                key={i}
                className="flex-1 rounded-[3px]"
                style={{ height: `${b}%`, background: i === bars.length - 1 ? "linear-gradient(180deg,#B197FC,#748FFC)" : "rgba(116,143,252,0.55)" }}
              />
            ))}
          </div>
        </div>
        <div className="rounded-[12px] p-3 flex items-center justify-between" style={{ background: "#E8EDFF" }}>
          <div>
            <div className="text-[10.5px]" style={{ color: C.sub }}>Waiting for your review</div>
            <div className="text-[14px] font-medium">November statement · $9.8K</div>
          </div>
          <span className="text-[11px] font-medium rounded-full px-3 py-1.5 text-white" style={{ background: C.ink }}>Review →</span>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <Kpi label="Occupancy · 30d" value="78%" />
          <Kpi label="Avg nightly rate" value="$412" />
        </div>
      </div>
    </Window>
  );
}

/* ---------------- Development OS ---------------- */

const UNITS: ("s" | "r" | "a")[] = "sssrsassrsaasrsssarsaass".split("") as ("s" | "r" | "a")[];

export function UnitGridMock({ dark = false }: { dark?: boolean }) {
  const style = {
    s: { background: dark ? "#fff" : C.ink, color: dark ? C.ink : "#fff" },
    r: { background: C.violet, color: "#fff" },
    a: { background: "transparent", color: dark ? "rgba(255,255,255,0.6)" : C.sub, border: `1px dashed ${dark ? "rgba(255,255,255,0.3)" : "#CDC8BE"}` },
  };
  return (
    <div aria-hidden="true" className="grid grid-cols-8 gap-1.5">
      {UNITS.map((u, i) => (
        <span key={i} className="h-7 rounded-[7px] text-[9px] font-medium flex items-center justify-center" style={style[u]}>
          A{i + 1}
        </span>
      ))}
    </div>
  );
}

export function SalesCabinetMock() {
  return (
    <Window title="Development OS · Sales" dark>
      <div className="p-5 flex flex-col gap-4" aria-hidden="true">
        <div className="flex items-start justify-between gap-3">
          <div>
            <div className="text-[10.5px] opacity-60">Contracted sales value</div>
            <div className="text-[30px] font-medium tracking-[-0.04em] leading-none mt-1">$4.21M</div>
            <div className="text-[10.5px] opacity-60 mt-1.5">14 sold · 4 reserved · 6 available</div>
          </div>
          <div className="text-right">
            <div className="text-[10.5px] opacity-60">Collected</div>
            <div className="text-[16px] font-medium">$2.38M</div>
          </div>
        </div>
        <MiniArea id="sales-trend" dark values={[0.4, 0.9, 1.1, 1.6, 2.2, 2.4, 2.9, 3.4, 3.6, 4.21]} h={70} />
        <UnitGridMock dark />
      </div>
    </Window>
  );
}

export function CashForecastMock() {
  return (
    <Window title="Executive · Cash">
      <div className="p-4 flex flex-col gap-3" aria-hidden="true">
        <div className="flex justify-between">
          <div>
            <div className="text-[10.5px]" style={{ color: C.sub }}>Cash on hand</div>
            <div className="text-[22px] font-medium tracking-[-0.03em] leading-none mt-1">$1.84M</div>
          </div>
          <div className="flex gap-3 text-right">
            {[["30d", "$1.52M"], ["60d", "$1.10M"], ["90d", "$0.86M"]].map(([k, v]) => (
              <div key={k}>
                <div className="text-[10px]" style={{ color: C.sub }}>In {k}</div>
                <div className="text-[12.5px] font-medium">{v}</div>
              </div>
            ))}
          </div>
        </div>
        <MiniArea id="cash" values={[1.5, 1.62, 1.58, 1.7, 1.76, 1.84]} h={70} />
      </div>
    </Window>
  );
}

export function BudgetMock() {
  const rows = [
    { k: "Structure", b: 100, a: 82, c: 12 },
    { k: "MEP", b: 100, a: 46, c: 30 },
    { k: "Finishes", b: 100, a: 18, c: 22 },
    { k: "Landscape", b: 100, a: 6, c: 8 },
  ];
  return (
    <Window title="Budget vs actual">
      <div className="p-4 flex flex-col gap-3" aria-hidden="true">
        {rows.map((r) => (
          <div key={r.k}>
            <div className="flex justify-between text-[11.5px]">
              <span>{r.k}</span>
              <span style={{ color: C.sub }}>{r.a + r.c}% used</span>
            </div>
            <div className="flex h-2 rounded-full overflow-hidden mt-1.5" style={{ background: C.inset }}>
              <span style={{ width: `${r.a}%`, background: C.ink }} />
              <span style={{ width: `${r.c}%`, background: C.violet }} />
            </div>
          </div>
        ))}
        <div className="flex gap-4 text-[10.5px] pt-1" style={{ color: C.sub }}>
          <span className="inline-flex items-center gap-1.5"><span className="h-2 w-2 rounded-[2px]" style={{ background: C.ink }} />Spent</span>
          <span className="inline-flex items-center gap-1.5"><span className="h-2 w-2 rounded-[2px]" style={{ background: C.violet }} />Ordered</span>
        </div>
      </div>
    </Window>
  );
}

export function ConstructionMock() {
  const phases = [
    { k: "Foundation", p: 100 },
    { k: "Structure", p: 86 },
    { k: "Roof", p: 40 },
    { k: "MEP", p: 22 },
    { k: "Finishes", p: 0 },
  ];
  return (
    <Window title="Construction · Cliff Villas">
      <div className="p-4 flex gap-4 items-center" aria-hidden="true">
        <MiniRing pct={58} size={96} label="58%" sub="complete" />
        <div className="flex-1 flex flex-col gap-2">
          {phases.map((p) => (
            <div key={p.k}>
              <div className="flex justify-between text-[11px]">
                <span>{p.k}</span>
                <span style={{ color: C.sub }}>{p.p}%</span>
              </div>
              <div className="mt-1">
                <Bar pct={p.p} color={p.p === 100 ? C.mint : C.indigo} h={5} />
              </div>
            </div>
          ))}
        </div>
      </div>
    </Window>
  );
}

export function InvestorPortalMock() {
  return (
    <Window title="Investor portal">
      <div className="p-4 flex flex-col gap-3" aria-hidden="true">
        <div className="rounded-[14px] p-4 text-white" style={{ background: "linear-gradient(135deg,#1E2440,#0F1222)" }}>
          <div className="flex justify-between">
            <div>
              <div className="text-[10.5px] opacity-60">Your NAV share</div>
              <div className="text-[26px] font-medium tracking-[-0.03em] leading-none mt-1">$1.31M</div>
            </div>
            <span className="self-start text-[10px] font-medium rounded-full px-2 py-0.5" style={{ background: "rgba(255,255,255,0.12)", color: "#8CE99A" }}>+11% QoQ</span>
          </div>
          <MiniArea id="inv-nav" dark values={[0.8, 0.96, 1.18, 1.31]} h={56} />
        </div>
        <div className="flex items-center gap-3 rounded-[12px] p-3" style={{ border: `1px solid ${C.line}` }}>
          <MiniRing pct={65} size={70} stroke={8} label="65%" sub="drawn" />
          <div className="flex-1 text-[11.5px] flex flex-col gap-1.5">
            <div className="flex justify-between"><span style={{ color: C.sub }}>Committed</span><span className="font-medium">$1.20M</span></div>
            <div className="flex justify-between"><span style={{ color: C.sub }}>Drawn</span><span className="font-medium">$780K</span></div>
            <div className="flex justify-between"><span style={{ color: C.sub }}>Still to call</span><span className="font-medium">$420K</span></div>
          </div>
        </div>
        <div className="rounded-[12px] p-3" style={{ border: `1px solid ${C.line}` }}>
          <div className="flex justify-between text-[11.5px]">
            <span>Construction spend vs budget</span>
            <span className="font-medium">71% used</span>
          </div>
          <div className="flex h-2 rounded-full overflow-hidden mt-2" style={{ background: C.inset }}>
            <span style={{ width: "57%", background: C.ink }} />
            <span style={{ width: "14%", background: C.violet }} />
          </div>
        </div>
      </div>
    </Window>
  );
}

export function CostLedgerMock() {
  const rows = [
    ["12 Dec", "Concrete pour · slab L2", "PT Beton Bali", "$18,400"],
    ["09 Dec", "Rebar delivery", "Steel Nusantara", "$7,250"],
    ["05 Dec", "Site supervisor · Nov", "Payroll", "$2,100"],
    ["02 Dec", "Timber roof frame (PO)", "Kayu Jaya", "$12,800"],
  ];
  return (
    <Window title="Project costs · every payment">
      <table aria-hidden="true" className="w-full text-[11.5px]">
        <tbody>
          {rows.map((r) => (
            <tr key={r[1]} style={{ borderBottom: `1px solid ${C.line}` }}>
              <td className="px-4 py-2.5" style={{ color: C.sub }}>{r[0]}</td>
              <td className="py-2.5">{r[1]}<div className="text-[10px]" style={{ color: C.sub }}>{r[2]}</div></td>
              <td className="px-4 py-2.5 text-right font-medium">{r[3]}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Window>
  );
}

export function PaymentScheduleMock() {
  const steps = [
    { k: "Booking", pct: 30, s: "paid" },
    { k: "Structure", pct: 40, s: "paid" },
    { k: "Roof & MEP", pct: 25, s: "due" },
    { k: "Handover", pct: 5, s: "later" },
  ];
  const tone = {
    paid: { bg: "#E3F5EC", c: "#0B7A55", t: "Paid" },
    due: { bg: "#FFF4D6", c: "#8A5A00", t: "Due 15 Jan" },
    later: { bg: C.inset, c: C.sub, t: "Upcoming" },
  } as const;
  return (
    <Window title="Buyer portal · Payments">
      <div className="p-4 flex flex-col gap-2.5" aria-hidden="true">
        <div className="flex h-2.5 rounded-full overflow-hidden gap-[3px]">
          {steps.map((s) => (
            <span key={s.k} style={{ flex: s.pct, background: s.s === "paid" ? C.indigo : s.s === "due" ? C.amber : C.inset }} />
          ))}
        </div>
        {steps.map((s) => (
          <div key={s.k} className="flex items-center justify-between rounded-[10px] px-3 py-2" style={{ background: "#FAF9F6" }}>
            <span className="text-[12px]">{s.pct}% · {s.k}</span>
            <span className="text-[10px] font-medium rounded-full px-2 py-0.5" style={{ background: tone[s.s as keyof typeof tone].bg, color: tone[s.s as keyof typeof tone].c }}>
              {tone[s.s as keyof typeof tone].t}
            </span>
          </div>
        ))}
      </div>
    </Window>
  );
}

export function AiAnswerMock({
  question = "Which villas earned less than last month, and why?",
}: {
  question?: string;
}) {
  return (
    <Window title="Ask Arconique">
      <div className="p-4 flex flex-col gap-3" aria-hidden="true">
        <div className="self-end max-w-[85%] rounded-[14px] rounded-br-[4px] px-3.5 py-2.5 text-[12.5px] text-white" style={{ background: C.ink }}>
          {question}
        </div>
        <div className="max-w-[92%] rounded-[14px] rounded-bl-[4px] px-3.5 py-3 text-[12.5px] leading-relaxed" style={{ background: C.inset }}>
          <strong>2 villas</strong> are down month-on-month:
          <ul className="m-0 mt-1.5 pl-4">
            <li>Villa Kaia −18%: 5 nights blocked for pool repair.</li>
            <li>Villa Lumi −9%: ADR fell after a rate change on 3 Dec.</li>
          </ul>
          <div className="mt-2 text-[10.5px]" style={{ color: C.sub }}>Sources: bookings, maintenance tickets, pricing rules</div>
        </div>
      </div>
    </Window>
  );
}

/* ---------------- phones ---------------- */

export function PhoneFrame({ children, label }: { children: React.ReactNode; label?: string }) {
  return (
    <div className="osx-phone" role={label ? "img" : undefined} aria-label={label} aria-hidden={label ? undefined : true}>
      <div className="osx-phone-screen">{children}</div>
    </div>
  );
}

export function GuestPhoneMock() {
  return (
    <PhoneFrame>
      <div className="relative h-[150px]" style={{ background: "url(/os/villa-pool.webp) center/cover" }}>
        <div className="absolute inset-x-0 bottom-0 p-4 text-white" style={{ background: "linear-gradient(180deg,transparent,rgba(0,0,0,0.55))" }}>
          <div className="text-[10px] opacity-80">Welcome, Anna</div>
          <div className="text-[16px] font-medium">Villa Sora · 21–26 Dec</div>
        </div>
      </div>
      <div className="p-3 flex flex-col gap-2">
        <div className="rounded-[12px] p-3 flex items-center justify-between" style={{ background: "#E3F5EC" }}>
          <span className="text-[12px] font-medium">Online check-in</span>
          <span className="text-[10px] font-medium" style={{ color: "#0B7A55" }}>Done ✓</span>
        </div>
        {[
          ["Wi-Fi & door code", "Tap to reveal"],
          ["House guide", "Pool, AC, trash days"],
          ["Order breakfast", "Served 8–10 am"],
          ["Book a driver", "Airport, day trips"],
        ].map(([a, b]) => (
          <div key={a} className="rounded-[12px] p-3" style={{ border: `1px solid ${C.line}` }}>
            <div className="text-[12px] font-medium">{a}</div>
            <div className="text-[10.5px]" style={{ color: C.sub }}>{b}</div>
          </div>
        ))}
      </div>
    </PhoneFrame>
  );
}

export function FieldPhoneMock() {
  const tasks = [
    { k: "Turnover · Villa Sora", t: "11:00–14:00", s: "In progress", c: C.amber },
    { k: "Linen restock · Kaia", t: "12:30", s: "To do", c: C.sub },
    { k: "Pool check · Lumi", t: "15:00", s: "To do", c: C.sub },
    { k: "Inspection · Sora", t: "13:45", s: "Done", c: C.mint },
  ];
  return (
    <PhoneFrame>
      <div className="p-4">
        <div className="text-[10.5px]" style={{ color: C.sub }}>Today · Wayan</div>
        <div className="text-[18px] font-medium tracking-[-0.02em]">4 tasks</div>
        <div className="mt-3">
          <Bar pct={25} color={C.mint} h={6} />
        </div>
      </div>
      <div className="px-3 pb-3 flex flex-col gap-2">
        {tasks.map((t) => (
          <div key={t.k} className="rounded-[12px] p-3" style={{ border: `1px solid ${C.line}` }}>
            <div className="flex justify-between gap-2">
              <span className="text-[12px] font-medium">{t.k}</span>
              <span className="text-[10px] font-medium" style={{ color: t.c }}>{t.s}</span>
            </div>
            <div className="text-[10.5px] mt-0.5" style={{ color: C.sub }}>{t.t}</div>
          </div>
        ))}
        <div className="rounded-[12px] p-3 text-center text-[12px] font-medium text-white" style={{ background: C.ink }}>
          Start checklist · 24 items
        </div>
      </div>
    </PhoneFrame>
  );
}

export function BuyerPhoneMock() {
  return (
    <PhoneFrame>
      <div className="p-4">
        <div className="text-[10.5px]" style={{ color: C.sub }}>Unit A7 · Cliff Villas</div>
        <div className="text-[18px] font-medium tracking-[-0.02em]">70% paid</div>
        <div className="mt-3">
          <Bar pct={70} color={C.indigo} h={7} />
        </div>
      </div>
      <div className="px-3 pb-3 flex flex-col gap-2">
        <div className="rounded-[12px] p-3" style={{ background: "#FFF4D6" }}>
          <div className="text-[12px] font-medium">Next payment · 25%</div>
          <div className="text-[10.5px]" style={{ color: "#8A5A00" }}>$87,500 · due 15 Jan</div>
        </div>
        <div className="rounded-[12px] overflow-hidden" style={{ border: `1px solid ${C.line}` }}>
          <div className="h-[92px]" style={{ background: "url(/os/project-aerial.webp) center/cover" }} />
          <div className="p-3">
            <div className="text-[12px] font-medium">Site update · 12 Dec</div>
            <div className="text-[10.5px]" style={{ color: C.sub }}>Roof frame on level 2 complete</div>
          </div>
        </div>
        {["Sale & purchase agreement", "Payment receipts (2)"].map((d) => (
          <div key={d} className="rounded-[12px] p-3 text-[12px]" style={{ border: `1px solid ${C.line}` }}>{d}</div>
        ))}
      </div>
    </PhoneFrame>
  );
}
