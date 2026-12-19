/**
 * Development OS marketing screens (HTML drawn, sample data only).
 * Same visual language as ../mock-screens.tsx. All decorative (aria-hidden).
 */
import * as React from "react";
import { MiniArea, MiniRing } from "../mock-screens";
import { Window } from "../primitives";

const C = {
  ink: "#141414",
  sub: "#6F6B64",
  line: "#EEEBE5",
  inset: "#F3F1EC",
  indigo: "#3B5BDB",
  violet: "#7C5CFF",
  mint: "#12B886",
  amber: "#F59F00",
};

function Bar({ pct, color = C.indigo, h = 6 }: { pct: number; color?: string; h?: number }) {
  return (
    <div className="rounded-full overflow-hidden" style={{ height: h, background: C.inset }}>
      <div className="h-full rounded-full" style={{ width: `${pct}%`, background: color }} />
    </div>
  );
}

function Pill({ children, bg, c }: { children: React.ReactNode; bg: string; c: string }) {
  return (
    <span className="text-[10px] font-medium rounded-full px-2 py-0.5 whitespace-nowrap" style={{ background: bg, color: c }}>
      {children}
    </span>
  );
}
const GREEN = { bg: "#E3F5EC", c: "#0B7A55" };
const AMBER = { bg: "#FFF4D6", c: "#8A5A00" };
const GREY = { bg: C.inset, c: C.sub };

/* ---------- lifecycle ---------- */

export function LifecycleMock() {
  const stages = [
    { k: "Land & permits", s: "Parcels, permits, drawings", p: 100, d: "Done" },
    { k: "Design & BOQ", s: "Specs, quantities, budget", p: 100, d: "Done" },
    { k: "Construction", s: "Schedule, site reports, QA", p: 58, d: "58%" },
    { k: "Sales", s: "Reservations to contracts", p: 70, d: "14 of 20 sold" },
    { k: "Handover", s: "Villa moves to management", p: 0, d: "Next" },
  ];
  return (
    <Window title="Project cycle · Cliff Villas">
      <div className="p-5 grid grid-cols-1 gap-4 sm:grid-cols-5" aria-hidden="true">
        {stages.map((s, i) => (
          <div key={s.k} className="flex flex-col gap-2">
            <div className="flex items-center gap-2">
              <span
                className="flex h-6 w-6 items-center justify-center rounded-full text-[11px] font-medium"
                style={{ background: s.p === 100 ? C.mint : s.p > 0 ? C.indigo : C.inset, color: s.p > 0 ? "#fff" : C.sub }}
              >
                {s.p === 100 ? "✓" : i + 1}
              </span>
              <span className="hidden sm:block h-px flex-1" style={{ background: C.line }} />
            </div>
            <div className="text-[13px] font-medium">{s.k}</div>
            <div className="text-[11px]" style={{ color: C.sub }}>{s.s}</div>
            <Bar pct={s.p} color={s.p === 100 ? C.mint : C.indigo} h={5} />
            <div className="text-[10.5px]" style={{ color: C.sub }}>{s.d}</div>
          </div>
        ))}
      </div>
    </Window>
  );
}

/* ---------- budget / costs ---------- */

export function CostCategoriesMock({ title = "Project costs · by category" }: { title?: string }) {
  const rows = [
    ["Structure", "$420K", "$344K", "$50K"],
    ["MEP", "$210K", "$97K", "$63K"],
    ["Finishes", "$260K", "$47K", "$57K"],
    ["Landscape & pool", "$90K", "$5K", "$7K"],
    ["Labour & supervision", "$140K", "$88K", "$0"],
  ];
  return (
    <Window title={title}>
      <div aria-hidden="true">
        <div className="grid grid-cols-[1.6fr_1fr_1fr_1fr] gap-2 px-4 py-2 text-[10px] uppercase tracking-wide" style={{ color: C.sub, borderBottom: `1px solid ${C.line}` }}>
          <span>Category</span><span className="text-right">Budget</span><span className="text-right">Actual</span><span className="text-right">Committed</span>
        </div>
        {rows.map((r) => (
          <div key={r[0]} className="grid grid-cols-[1.6fr_1fr_1fr_1fr] gap-2 px-4 py-2.5 text-[11.5px]" style={{ borderBottom: `1px solid ${C.line}` }}>
            <span>{r[0]}</span>
            <span className="text-right" style={{ color: C.sub }}>{r[1]}</span>
            <span className="text-right font-medium">{r[2]}</span>
            <span className="text-right" style={{ color: C.violet }}>{r[3]}</span>
          </div>
        ))}
        <div className="grid grid-cols-[1.6fr_1fr_1fr_1fr] gap-2 px-4 py-3 text-[12px] font-medium">
          <span>Total</span><span className="text-right">$1.12M</span><span className="text-right">$581K</span><span className="text-right" style={{ color: C.violet }}>$177K</span>
        </div>
      </div>
    </Window>
  );
}

export function ProcurementMock() {
  const steps = [
    { k: "Purchase request", v: "PR-0142 · Roof timber", s: "Approved", t: GREEN },
    { k: "Purchase order", v: "PO-0088 · Kayu Jaya · $12,800", s: "Sent", t: GREEN },
    { k: "Delivery", v: "Received 4 of 6 pallets", s: "Partial", t: AMBER },
    { k: "Vendor invoice", v: "INV-311 · matched to PO", s: "To pay", t: GREY },
  ];
  return (
    <Window title="Procurement · PR to payment">
      <div className="p-4 flex flex-col gap-2" aria-hidden="true">
        {steps.map((s, i) => (
          <div key={s.k} className="flex items-center gap-3 rounded-[10px] px-3 py-2.5" style={{ background: "#FAF9F6" }}>
            <span className="flex h-5 w-5 items-center justify-center rounded-full text-[10px]" style={{ background: C.ink, color: "#fff" }}>{i + 1}</span>
            <div className="flex-1 min-w-0">
              <div className="text-[12px] font-medium">{s.k}</div>
              <div className="text-[10.5px] truncate" style={{ color: C.sub }}>{s.v}</div>
            </div>
            <Pill {...s.t}>{s.s}</Pill>
          </div>
        ))}
      </div>
    </Window>
  );
}

export function SiteReportMock() {
  return (
    <Window title="Site report · 12 Dec">
      <div className="p-4 flex flex-col gap-3" aria-hidden="true">
        <div className="grid grid-cols-3 gap-2">
          {["/os/project-aerial.webp", "/os/villa-hillside.webp", "/os/villa-pool.webp"].map((src) => (
            <div key={src} className="h-[84px] rounded-[10px]" style={{ background: `url(${src}) center/cover` }} />
          ))}
        </div>
        <div>
          <div className="text-[12.5px] font-medium">Level 2 roof frame complete</div>
          <div className="text-[11px] mt-1" style={{ color: C.sub }}>Crew of 14 on site. Rebar inspection passed. Rain delay on the north terrace, 2 hours.</div>
        </div>
        <div className="flex gap-2">
          <Pill {...GREEN}>QA passed</Pill>
          <Pill {...AMBER}>1 snag open</Pill>
          <Pill {...GREY}>Safety: no incidents</Pill>
        </div>
      </div>
    </Window>
  );
}

/* ---------- sales / payments ---------- */

export function PricingRulesMock() {
  const rows = [
    ["Base price per unit", "Type A · 2 bed", "$285,000"],
    ["Floor premium", "Upper level", "+4%"],
    ["View premium", "Ocean view", "+6%"],
    ["Early-bird discount", "First 5 contracts", "-3%"],
  ];
  return (
    <Window title="Pricing rules · Cliff Villas">
      <div aria-hidden="true">
        {rows.map((r) => (
          <div key={r[0]} className="flex items-center justify-between gap-3 px-4 py-2.5 text-[11.5px]" style={{ borderBottom: `1px solid ${C.line}` }}>
            <div>
              <div className="font-medium">{r[0]}</div>
              <div className="text-[10.5px]" style={{ color: C.sub }}>{r[1]}</div>
            </div>
            <span className="font-medium">{r[2]}</span>
          </div>
        ))}
        <div className="px-4 py-3 flex justify-between text-[12px]">
          <span style={{ color: C.sub }}>Unit A7 final price</span>
          <span className="font-medium">$312,550</span>
        </div>
      </div>
    </Window>
  );
}

export function PipelineMock() {
  const cols = [
    { k: "Leads", n: 38, items: ["Anna K. · WhatsApp", "Marco R. · Agent"] },
    { k: "Reserved", n: 4, items: ["A7 · deposit paid", "B2 · 5 days left"] },
    { k: "Contract", n: 14, items: ["A1 · signed copy filed", "A3 · awaiting 2nd stage"] },
  ];
  return (
    <Window title="Sales pipeline">
      <div className="p-4 grid grid-cols-3 gap-3" aria-hidden="true">
        {cols.map((c) => (
          <div key={c.k} className="rounded-[12px] p-2.5 flex flex-col gap-2" style={{ background: "#FAF9F6" }}>
            <div className="flex justify-between text-[11px]">
              <span className="font-medium">{c.k}</span>
              <span style={{ color: C.sub }}>{c.n}</span>
            </div>
            {c.items.map((i) => (
              <div key={i} className="rounded-[8px] bg-white px-2 py-2 text-[10.5px]" style={{ border: `1px solid ${C.line}` }}>{i}</div>
            ))}
          </div>
        ))}
      </div>
    </Window>
  );
}

export function CollectionsMock() {
  const rows = [
    ["A1 · M. Rossi", "$87,500", "Paid", GREEN],
    ["A3 · L. Chen", "$62,000", "Due in 6 days", AMBER],
    ["B2 · Petrov Ltd", "$41,250", "9 days overdue", { bg: "#FDE8E8", c: "#B42318" }],
    ["B4 · S. Haas", "$55,000", "Upcoming", GREY],
  ] as const;
  return (
    <Window title="Collections · this month">
      <div aria-hidden="true">
        <div className="px-4 pt-4 flex items-end justify-between">
          <div>
            <div className="text-[10.5px]" style={{ color: C.sub }}>Collected / expected</div>
            <div className="text-[20px] font-medium tracking-[-0.03em] leading-none mt-1">$149K / $246K</div>
          </div>
          <MiniRing pct={61} size={58} stroke={7} label="61%" />
        </div>
        <div className="mt-3">
          {rows.map((r) => (
            <div key={r[0]} className="flex items-center justify-between px-4 py-2.5 text-[11.5px]" style={{ borderTop: `1px solid ${C.line}` }}>
              <div>
                <div>{r[0]}</div>
                <div className="font-medium">{r[1]}</div>
              </div>
              <Pill {...r[3]}>{r[2]}</Pill>
            </div>
          ))}
        </div>
      </div>
    </Window>
  );
}

/* ---------- investors ---------- */

export function CapitalCallsMock() {
  const calls = [
    { k: "Call 1 · Land & permits", amt: "$300K", pct: 100, s: "Fully funded", t: GREEN },
    { k: "Call 2 · Structure", amt: "$480K", pct: 100, s: "Fully funded", t: GREEN },
    { k: "Call 3 · MEP & roof", amt: "$420K", pct: 62, s: "5 of 8 paid", t: AMBER },
  ];
  return (
    <Window title="Capital calls">
      <div className="p-4 flex flex-col gap-3" aria-hidden="true">
        {calls.map((c) => (
          <div key={c.k} className="rounded-[12px] p-3" style={{ border: `1px solid ${C.line}` }}>
            <div className="flex items-center justify-between gap-2">
              <span className="text-[12px] font-medium">{c.k}</span>
              <Pill {...c.t}>{c.s}</Pill>
            </div>
            <div className="flex items-center gap-3 mt-2">
              <span className="text-[15px] font-medium tracking-[-0.02em] w-[56px]">{c.amt}</span>
              <div className="flex-1"><Bar pct={c.pct} color={c.pct === 100 ? C.mint : C.indigo} /></div>
            </div>
          </div>
        ))}
      </div>
    </Window>
  );
}

export function DistributionsMock() {
  const rows = [
    ["Q3 · Villa sale A1", "$62,400", "Paid 14 Nov"],
    ["Q3 · Villa sale A3", "$48,100", "Paid 14 Nov"],
    ["Q4 · Villa sale B2", "$55,900", "Scheduled"],
  ];
  return (
    <Window title="Distributions">
      <div aria-hidden="true">
        <div className="px-4 pt-4">
          <div className="text-[10.5px]" style={{ color: C.sub }}>Distributed to date</div>
          <div className="text-[22px] font-medium tracking-[-0.03em] leading-none mt-1">$110.5K</div>
        </div>
        <div className="mt-3">
          {rows.map((r) => (
            <div key={r[0]} className="flex items-center justify-between px-4 py-2.5 text-[11.5px]" style={{ borderTop: `1px solid ${C.line}` }}>
              <div>
                <div>{r[0]}</div>
                <div className="text-[10px]" style={{ color: C.sub }}>{r[2]}</div>
              </div>
              <span className="font-medium">{r[1]}</span>
            </div>
          ))}
        </div>
      </div>
    </Window>
  );
}

export function CoOwnershipMock() {
  const units = [
    { u: "B5 · 3 bed", split: [["Developer", 40, C.ink], ["Investor A", 35, C.indigo], ["Investor B", 25, C.violet]] },
    { u: "B6 · 2 bed", split: [["Developer", 60, C.ink], ["Investor A", 40, C.indigo]] },
  ] as const;
  return (
    <Window title="Unsold units · co-ownership">
      <div className="p-4 flex flex-col gap-4" aria-hidden="true">
        {units.map((u) => (
          <div key={u.u}>
            <div className="text-[12px] font-medium mb-2">{u.u}</div>
            <div className="flex h-3 rounded-full overflow-hidden gap-[2px]">
              {u.split.map((s) => (
                <span key={s[0]} style={{ flex: s[1], background: s[2] }} />
              ))}
            </div>
            <div className="flex flex-wrap gap-x-4 gap-y-1 mt-2 text-[10.5px]" style={{ color: C.sub }}>
              {u.split.map((s) => (
                <span key={s[0]} className="inline-flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-[2px]" style={{ background: s[2] }} />
                  {s[0]} {s[1]}%
                </span>
              ))}
            </div>
          </div>
        ))}
        <div className="text-[10.5px]" style={{ color: C.sub }}>Sale proceeds follow the shares when a unit sells.</div>
      </div>
    </Window>
  );
}

export function DocumentsMock({ title = "Documents" }: { title?: string }) {
  const docs = [
    ["Building permit (IMB)", "PDF · Jun 2026"],
    ["Structural drawings, rev C", "PDF · Oct 2026"],
    ["Q3 investor report", "PDF · Nov 2026"],
    ["Land certificate", "PDF · Mar 2026"],
  ];
  return (
    <Window title={title}>
      <div aria-hidden="true">
        {docs.map((d) => (
          <div key={d[0]} className="flex items-center gap-3 px-4 py-2.5" style={{ borderBottom: `1px solid ${C.line}` }}>
            <span className="flex h-8 w-7 items-center justify-center rounded-[6px] text-[9px] font-medium" style={{ background: C.inset, color: C.sub }}>PDF</span>
            <div className="flex-1 min-w-0">
              <div className="text-[12px] truncate">{d[0]}</div>
              <div className="text-[10px]" style={{ color: C.sub }}>{d[1]}</div>
            </div>
            <span className="text-[10.5px]" style={{ color: C.indigo }}>Download</span>
          </div>
        ))}
      </div>
    </Window>
  );
}

export function InvestorRequestsMock() {
  const rows = [
    ["R. Haas", "Please share the MEP contract", "Open", AMBER],
    ["Nova Capital", "Updated schedule for Q1?", "Answered", GREEN],
    ["T. Lindqvist", "Wallet withdrawal to bank", "Open", AMBER],
  ] as const;
  return (
    <Window title="Investor requests · developer view">
      <div aria-hidden="true">
        {rows.map((r) => (
          <div key={r[1]} className="flex items-center justify-between gap-3 px-4 py-3" style={{ borderBottom: `1px solid ${C.line}` }}>
            <div className="min-w-0">
              <div className="text-[12px] font-medium">{r[0]}</div>
              <div className="text-[10.5px] truncate" style={{ color: C.sub }}>{r[1]}</div>
            </div>
            <Pill {...r[3]}>{r[2]}</Pill>
          </div>
        ))}
        <div className="px-4 py-3 text-[10.5px]" style={{ color: C.sub }}>3 investors with access · 2 projects</div>
      </div>
    </Window>
  );
}

export function AgentsMock() {
  const rows = [
    ["Bali Prime Agency", "3 contracts", "$9,360"],
    ["M. Rossi (independent)", "1 contract", "$3,120"],
  ];
  return (
    <Window title="Agents & commissions">
      <div aria-hidden="true">
        {rows.map((r) => (
          <div key={r[0]} className="flex items-center justify-between px-4 py-2.5 text-[11.5px]" style={{ borderBottom: `1px solid ${C.line}` }}>
            <div>
              <div>{r[0]}</div>
              <div className="text-[10px]" style={{ color: C.sub }}>{r[1]}</div>
            </div>
            <span className="font-medium">{r[2]}</span>
          </div>
        ))}
        <div className="px-4 py-3 text-[10.5px]" style={{ color: C.sub }}>Commission accrues when the contract is recorded.</div>
      </div>
    </Window>
  );
}

/* ---------- buyer ---------- */

export function BuyerProgressMock() {
  return (
    <Window title="Buyer portal · Unit A7">
      <div className="p-4 flex gap-4 items-center" aria-hidden="true">
        <MiniRing pct={70} size={92} label="70%" sub="paid" />
        <div className="flex-1 text-[11.5px] flex flex-col gap-2">
          <div className="flex justify-between"><span style={{ color: C.sub }}>Contract price</span><span className="font-medium">$350,000</span></div>
          <div className="flex justify-between"><span style={{ color: C.sub }}>Paid</span><span className="font-medium">$245,000</span></div>
          <div className="flex justify-between"><span style={{ color: C.sub }}>Next · 15 Jan</span><span className="font-medium">$87,500</span></div>
          <Bar pct={70} />
        </div>
      </div>
    </Window>
  );
}

export function ProgressReportMock() {
  return (
    <Window title="Buyer portal · Progress reports">
      <div aria-hidden="true">
        {[
          ["December report", "Roof frame complete · 58% built", "/os/project-aerial.webp"],
          ["November report", "Structure level 2 poured", "/os/villa-hillside.webp"],
        ].map((r) => (
          <div key={r[0]} className="flex gap-3 p-3" style={{ borderBottom: `1px solid ${C.line}` }}>
            <div className="h-[56px] w-[72px] shrink-0 rounded-[8px]" style={{ background: `url(${r[2]}) center/cover` }} />
            <div>
              <div className="text-[12px] font-medium">{r[0]}</div>
              <div className="text-[10.5px]" style={{ color: C.sub }}>{r[1]}</div>
            </div>
          </div>
        ))}
      </div>
    </Window>
  );
}

/* ---------- handover ---------- */

export function HandoverMock() {
  return (
    <Window title="Villa handover">
      <div className="p-5 flex flex-col gap-4" aria-hidden="true">
        <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-3">
          <div className="rounded-[12px] p-3" style={{ background: "#FAF9F6", border: `1px solid ${C.line}` }}>
            <div className="text-[10px] uppercase tracking-wide" style={{ color: C.sub }}>Development OS</div>
            <div className="text-[13px] font-medium mt-1">Cliff Villas · A7</div>
            <div className="text-[10.5px]" style={{ color: C.sub }}>Built, sold, handed over</div>
          </div>
          <span className="text-[18px]" style={{ color: C.indigo }}>→</span>
          <div className="rounded-[12px] p-3" style={{ background: "#F1F4FE", border: `1px solid #D9E1FB` }}>
            <div className="text-[10px] uppercase tracking-wide" style={{ color: C.sub }}>Management OS</div>
            <div className="text-[13px] font-medium mt-1">Villa A7 · live</div>
            <div className="text-[10.5px]" style={{ color: C.sub }}>Ready for bookings</div>
          </div>
        </div>
        <div className="rounded-[12px] p-3" style={{ border: `1px solid ${C.line}` }}>
          <div className="text-[11px] font-medium mb-2">Carried over</div>
          {["Villa details: beds, baths, areas, location", "Owners and ownership shares (total 100%)", "Project link to the receiving company"].map((t) => (
            <div key={t} className="flex gap-2 text-[11px] py-0.5"><span style={{ color: C.mint }}>✓</span>{t}</div>
          ))}
        </div>
        <div className="flex h-3 rounded-full overflow-hidden gap-[2px]">
          <span style={{ flex: 60, background: C.ink }} /><span style={{ flex: 40, background: C.indigo }} />
        </div>
        <div className="text-[10.5px]" style={{ color: C.sub }}>Owner shares 60% / 40%. The receiving administrator accepts the handover.</div>
      </div>
    </Window>
  );
}

export function PortfolioTrendMock() {
  return (
    <Window title="Executive · Portfolio">
      <div className="p-4" aria-hidden="true">
        <div className="text-[10.5px]" style={{ color: C.sub }}>Total project value</div>
        <div className="text-[22px] font-medium tracking-[-0.03em] leading-none mt-1">$6.8M</div>
        <MiniArea id="dev-portfolio" values={[2.1, 2.6, 3.4, 4.0, 5.1, 5.9, 6.8]} h={64} />
      </div>
    </Window>
  );
}
