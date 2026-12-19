/**
 * Management OS page screens — HTML drawn, sample data only (decorative).
 */
import * as React from "react";
import { Window } from "../primitives";
import { MiniRing, PhoneFrame } from "../mock-screens";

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

function Bar({ pct, color = C.indigo, h = 6 }: { pct: number; color?: string; h?: number }) {
  return (
    <div className="rounded-full overflow-hidden" style={{ height: h, background: C.inset }}>
      <div className="h-full rounded-full" style={{ width: `${pct}%`, background: color }} />
    </div>
  );
}

function Pill({ children, bg, fg }: { children: React.ReactNode; bg: string; fg: string }) {
  return (
    <span className="text-[10px] font-medium rounded-full px-2 py-0.5 whitespace-nowrap" style={{ background: bg, color: fg }}>
      {children}
    </span>
  );
}
const GREEN = { bg: "#E3F5EC", fg: "#0B7A55" };
const AMBER = { bg: "#FFF4D6", fg: "#8A5A00" };
const BLUE = { bg: "#E8EDFF", fg: "#3B5BDB" };
const GREY = { bg: C.inset, fg: C.sub };

/* ---------------- calendar + pricing ---------------- */

export function PricingRulesMock() {
  const seasons = [
    { n: "Low season", d: "Jan 10 – Mar 31", p: "$320", w: 38, c: "#A9B8F5" },
    { n: "High season", d: "Jul 1 – Sep 15", p: "$480", w: 72, c: C.indigo },
    { n: "Peak · Christmas & NY", d: "Dec 20 – Jan 5", p: "$690", w: 100, c: C.violet },
  ];
  return (
    <Window title="Pricing rules · Villa Sora">
      <div className="p-4 flex flex-col gap-3" aria-hidden="true">
        {seasons.map((s) => (
          <div key={s.n} className="rounded-[12px] p-3" style={{ border: `1px solid ${C.line}` }}>
            <div className="flex justify-between items-baseline">
              <span className="text-[12.5px] font-medium">{s.n}</span>
              <span className="text-[15px] font-medium tracking-[-0.02em]">{s.p}<span className="text-[10px]" style={{ color: C.sub }}> / night</span></span>
            </div>
            <div className="text-[10.5px] mt-0.5 mb-2" style={{ color: C.sub }}>{s.d}</div>
            <Bar pct={s.w} color={s.c} />
          </div>
        ))}
        <div className="grid grid-cols-3 gap-2">
          {[["Min stay", "3 nights"], ["Weekend", "+12%"], ["Long stay 14+", "−10%"]].map(([k, v]) => (
            <div key={k} className="rounded-[12px] p-3" style={{ background: C.inset }}>
              <div className="text-[10px]" style={{ color: C.sub }}>{k}</div>
              <div className="text-[13px] font-medium mt-0.5">{v}</div>
            </div>
          ))}
        </div>
      </div>
    </Window>
  );
}

export function BookingListMock() {
  const rows = [
    ["Anna K.", "Villa Sora", "21–26 Dec", "Direct", "$3,450", GREEN, "Paid"],
    ["Liam T.", "Villa Kaia", "22–29 Dec", "Airbnb", "$4,080", AMBER, "Deposit"],
    ["Mei W.", "Villa Lumi", "24–28 Dec", "Direct", "$2,760", BLUE, "Hold"],
    ["Jonas B.", "Villa Sora", "28 Dec–4 Jan", "Booking.com", "$4,830", GREEN, "Paid"],
  ] as const;
  return (
    <Window title="Bookings">
      <div className="p-4" aria-hidden="true">
        <div className="flex gap-1.5 mb-3">
          {["All", "Arriving", "In house", "Departing"].map((t, i) => (
            <span key={t} className="text-[10.5px] font-medium rounded-full px-2.5 py-1" style={{ background: i === 0 ? C.ink : C.inset, color: i === 0 ? "#fff" : C.sub }}>{t}</span>
          ))}
        </div>
        {rows.map((r) => (
          <div key={r[0]} className="grid grid-cols-[1.2fr_1fr_.8fr_auto] items-center gap-2 py-2.5 text-[11.5px]" style={{ borderTop: `1px solid ${C.line}` }}>
            <div>
              <div className="font-medium">{r[0]}</div>
              <div className="text-[10px]" style={{ color: C.sub }}>{r[1]} · {r[3]}</div>
            </div>
            <span style={{ color: C.sub }}>{r[2]}</span>
            <span className="font-medium">{r[4]}</span>
            <Pill bg={r[5].bg} fg={r[5].fg}>{r[6]}</Pill>
          </div>
        ))}
      </div>
    </Window>
  );
}

/* ---------------- channels ---------------- */

export function ChannelsMock() {
  return (
    <Window title="Calendars & channels">
      <div className="p-4 flex flex-col gap-2.5" aria-hidden="true">
        {[
          ["Direct bookings", "Your booking page and manual entries", <Pill key="a" {...GREEN}>Live</Pill>],
          ["Calendar export (iCal)", "One private link per villa. Paste it into Airbnb, Booking.com or Vrbo to block dates.", <Pill key="b" {...GREEN}>Live</Pill>],
          ["Airbnb two-way sync", "Reservations and rates pulled in automatically", <Pill key="c" {...AMBER}>Coming soon</Pill>],
          ["Booking.com two-way sync", "Reservations and rates pulled in automatically", <Pill key="d" {...AMBER}>Coming soon</Pill>],
        ].map((r, i) => (
          <div key={i} className="rounded-[12px] p-3 flex items-center justify-between gap-3" style={{ border: `1px solid ${C.line}` }}>
            <div>
              <div className="text-[12.5px] font-medium">{r[0] as string}</div>
              <div className="text-[10.5px] mt-0.5" style={{ color: C.sub }}>{r[1] as string}</div>
            </div>
            {r[2]}
          </div>
        ))}
      </div>
    </Window>
  );
}

/* ---------------- housekeeping ---------------- */

export function TurnoverBoardMock() {
  const cols: { t: string; items: [string, string, string][] }[] = [
    { t: "Checked out", items: [["Villa Sora", "11:00 out", "Cleaner: Wayan"], ["Villa Lumi", "11:00 out", "Unassigned"]] },
    { t: "Cleaning", items: [["Villa Kaia", "Started 11:20", "Cleaner: Putu"]] },
    { t: "Inspection", items: [["Villa Ayu", "Photos sent", "Villa manager"]] },
    { t: "Ready", items: [["Villa Rani", "Ready 13:05", "Guest at 14:00"]] },
  ];
  const tones = [AMBER, BLUE, BLUE, GREEN];
  return (
    <Window title="Turnovers · today">
      <div className="p-4" aria-hidden="true">
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          {cols.map((c, ci) => (
            <div key={c.t} className="rounded-[12px] p-2 flex flex-col gap-2" style={{ background: C.inset }}>
              <div className="flex items-center justify-between px-1">
                <span className="text-[10.5px] font-medium">{c.t}</span>
                <Pill {...tones[ci]}>{c.items.length}</Pill>
              </div>
              {c.items.map((it) => (
                <div key={it[0]} className="rounded-[10px] bg-white p-2.5">
                  <div className="text-[11.5px] font-medium">{it[0]}</div>
                  <div className="text-[10px]" style={{ color: C.sub }}>{it[1]}</div>
                  <div className="text-[10px] mt-1" style={{ color: it[2] === "Unassigned" ? C.red : C.sub }}>{it[2]}</div>
                </div>
              ))}
            </div>
          ))}
        </div>
        <div className="mt-3 rounded-[12px] p-3 flex items-center justify-between" style={{ background: "#E8EDFF" }}>
          <span className="text-[11.5px]">Turnover window <b>11:00 → 14:00</b> · edit per company</span>
          <span className="text-[10.5px]" style={{ color: C.sub }}>3 h</span>
        </div>
      </div>
    </Window>
  );
}

/* ---------------- maintenance & stock ---------------- */

export function MaintenanceMock() {
  const t = [
    ["Pool pump noise", "Villa Kaia", "High", AMBER, "Contractor assigned"],
    ["AC not cooling · master", "Villa Sora", "Urgent", { bg: "#FDE8E8", fg: "#B42318" }, "Open"],
    ["Replace garden lights", "Villa Lumi", "Low", GREY, "Scheduled 23 Dec"],
  ] as const;
  return (
    <Window title="Maintenance tickets">
      <div className="p-4 flex flex-col gap-2" aria-hidden="true">
        {t.map((r) => (
          <div key={r[0]} className="rounded-[12px] p-3 flex items-center justify-between gap-3" style={{ border: `1px solid ${C.line}` }}>
            <div>
              <div className="text-[12px] font-medium">{r[0]}</div>
              <div className="text-[10.5px]" style={{ color: C.sub }}>{r[1]} · {r[4]}</div>
            </div>
            <Pill bg={r[3].bg} fg={r[3].fg}>{r[2]}</Pill>
          </div>
        ))}
        <div className="rounded-[12px] p-3 mt-1" style={{ background: C.inset }}>
          <div className="text-[10.5px] font-medium mb-2">Stock · linen and supplies</div>
          {[["Bath towels", 72, C.mint], ["Pool chemicals", 28, C.amber], ["Welcome kits", 54, C.indigo]].map(([k, v, c]) => (
            <div key={k as string} className="grid grid-cols-[110px_1fr_28px] items-center gap-2 text-[10.5px] mb-1.5">
              <span>{k as string}</span><Bar pct={v as number} color={c as string} /><span style={{ color: C.sub }}>{v}%</span>
            </div>
          ))}
        </div>
      </div>
    </Window>
  );
}

/* ---------------- guests ---------------- */

export function GuestJourneyMock() {
  const steps = [
    ["Booked", "Confirmation sent", true],
    ["Pre-arrival", "Check-in form and ID", true],
    ["Arrival", "Door code, Wi-Fi, house guide", true],
    ["Stay", "Requests and services", false],
    ["Departure", "Check-out, review request", false],
  ] as const;
  return (
    <Window title="Guest journey · Anna K.">
      <div className="p-4" aria-hidden="true">
        {steps.map((s, i) => (
          <div key={s[0]} className="flex gap-3">
            <div className="flex flex-col items-center">
              <span className="h-3 w-3 rounded-full mt-1" style={{ background: s[2] ? C.mint : "#fff", border: `2px solid ${s[2] ? C.mint : "#D8D3C9"}` }} />
              {i < steps.length - 1 ? <span className="w-px flex-1" style={{ background: C.line }} /> : null}
            </div>
            <div className="pb-4">
              <div className="text-[12.5px] font-medium">{s[0]}</div>
              <div className="text-[10.5px]" style={{ color: C.sub }}>{s[1]}</div>
            </div>
          </div>
        ))}
      </div>
    </Window>
  );
}

/* ---------------- owners / finance ---------------- */

export function StatementMock() {
  const lines: [string, string, boolean?][] = [
    ["Gross rental revenue", "$18,420"],
    ["Channel and payment fees", "−$1,150"],
    ["Management fee (20%)", "−$3,454"],
    ["Cleaning and supplies", "−$960"],
    ["Maintenance", "−$410"],
    ["Net to owner", "$12,446", true],
  ];
  return (
    <Window title="November statement · Villa Sora">
      <div className="p-4 flex flex-col gap-1" aria-hidden="true">
        {lines.map(([k, v, strong]) => (
          <div
            key={k}
            className="flex justify-between text-[12px] py-2"
            style={{ borderTop: strong ? `2px solid ${C.ink}` : `1px solid ${C.line}`, fontWeight: strong ? 600 : 400, fontSize: strong ? 14 : 12 }}
          >
            <span>{k}</span><span>{v}</span>
          </div>
        ))}
        <div className="flex gap-2 mt-2">
          <Pill {...BLUE}>Awaiting approval</Pill>
          <Pill {...GREY}>PDF</Pill>
        </div>
      </div>
    </Window>
  );
}

export function PayoutsMock() {
  const rows = [
    ["Nov 2026", "$12,446", "Paid 8 Dec", GREEN],
    ["Oct 2026", "$9,810", "Paid 8 Nov", GREEN],
    ["Sep 2026", "$11,060", "Paid 8 Oct", GREEN],
    ["Dec 2026", "$14,200", "Pending", AMBER],
  ] as const;
  return (
    <Window title="Payouts">
      <div className="p-4" aria-hidden="true">
        <div className="text-[10.5px]" style={{ color: C.sub }}>Paid out this year</div>
        <div className="text-[26px] font-medium tracking-[-0.03em] leading-none mt-1 mb-3">$118,300</div>
        {rows.map((r) => (
          <div key={r[0]} className="flex items-center justify-between py-2.5 text-[12px]" style={{ borderTop: `1px solid ${C.line}` }}>
            <span className="font-medium">{r[0]}</span>
            <span>{r[1]}</span>
            <Pill bg={r[3].bg} fg={r[3].fg}>{r[2]}</Pill>
          </div>
        ))}
      </div>
    </Window>
  );
}

export function PayrollMock() {
  return (
    <Window title="Payroll · December">
      <div className="p-4" aria-hidden="true">
        {[["Wayan · housekeeper", "IDR 4,800,000"], ["Putu · housekeeper", "IDR 4,800,000"], ["Made · security", "IDR 5,200,000"], ["Dewi · villa manager", "IDR 9,500,000"]].map(([k, v]) => (
          <div key={k} className="flex items-center justify-between py-2.5 text-[12px]" style={{ borderTop: `1px solid ${C.line}` }}>
            <span>{k}</span><span className="font-medium">{v}</span>
          </div>
        ))}
        <div className="mt-2 flex gap-2"><Pill {...BLUE}>Indonesia rules</Pill><Pill {...GREY}>Draft</Pill></div>
      </div>
    </Window>
  );
}

/* ---------------- team ---------------- */

export function RolesMock() {
  const roles = [
    ["Villa manager", "Bookings, tasks, tickets, guests", "#E8EDFF"],
    ["Booking manager", "Calendar, pricing, reservations", "#F3E8FF"],
    ["Housekeeper", "Own turnovers and checklists", "#E3F5EC"],
    ["Security", "Patrol logs and incidents", "#FFF4D6"],
    ["Concierge", "Guest requests and services", "#ECE9C9"],
  ];
  return (
    <Window title="Team & roles">
      <div className="p-4 flex flex-col gap-2" aria-hidden="true">
        {roles.map(([n, d, bg]) => (
          <div key={n} className="rounded-[12px] p-3 flex items-center gap-3" style={{ background: bg }}>
            <span className="h-8 w-8 rounded-full bg-white flex items-center justify-center text-[12px] font-medium">{n[0]}</span>
            <div className="flex-1">
              <div className="text-[12.5px] font-medium">{n}</div>
              <div className="text-[10.5px]" style={{ color: C.sub }}>{d}</div>
            </div>
            <span className="text-[10px]" style={{ color: C.sub }}>own login</span>
          </div>
        ))}
      </div>
    </Window>
  );
}

export function SetupStepsMock() {
  const steps = [["Company", "Name, currency, time zone", 100], ["Villas", "Add or import your properties", 100], ["Team", "Invite your people", 60], ["Roles", "Pick what each person sees", 0]] as const;
  return (
    <Window title="Guided setup">
      <div className="p-4 flex flex-col gap-3" aria-hidden="true">
        {steps.map((s, i) => (
          <div key={s[0]} className="flex items-center gap-3 rounded-[12px] p-3" style={{ border: `1px solid ${C.line}` }}>
            <span className="h-7 w-7 rounded-full flex items-center justify-center text-[11px] font-medium" style={{ background: s[2] === 100 ? C.mint : C.inset, color: s[2] === 100 ? "#fff" : C.ink }}>{s[2] === 100 ? "✓" : i + 1}</span>
            <div className="flex-1">
              <div className="text-[12.5px] font-medium">{s[0]}</div>
              <div className="text-[10.5px] mb-1.5" style={{ color: C.sub }}>{s[1]}</div>
              <Bar pct={s[2]} color={C.mint} h={4} />
            </div>
          </div>
        ))}
      </div>
    </Window>
  );
}

/* ---------------- owner portal ---------------- */

export function OwnerStaysMock() {
  const days = Array.from({ length: 28 }, (_, i) => i + 1);
  const booked = new Set([3, 4, 5, 6, 7, 12, 13, 14, 19, 20, 21, 22]);
  const own = new Set([26, 27, 28]);
  return (
    <Window title="Calendar · Villa Sora">
      <div className="p-4" aria-hidden="true">
        <div className="grid grid-cols-7 gap-1.5 text-center text-[10.5px]">
          {days.map((d) => (
            <span key={d} className="rounded-[8px] py-2" style={{ background: own.has(d) ? C.violet : booked.has(d) ? "#A9B8F5" : C.inset, color: own.has(d) ? "#fff" : C.ink }}>{d}</span>
          ))}
        </div>
        <div className="flex flex-wrap gap-3 mt-3 text-[10.5px]" style={{ color: C.sub }}>
          <span><i className="inline-block h-2 w-2 rounded-sm mr-1" style={{ background: "#A9B8F5" }} />Guest booking</span>
          <span><i className="inline-block h-2 w-2 rounded-sm mr-1" style={{ background: C.violet }} />Your stay</span>
          <span><i className="inline-block h-2 w-2 rounded-sm mr-1" style={{ background: C.inset }} />Available</span>
        </div>
        <div className="mt-3 rounded-[12px] p-3 flex items-center justify-between" style={{ background: "#E8EDFF" }}>
          <div>
            <div className="text-[10.5px]" style={{ color: C.sub }}>Owner stay request</div>
            <div className="text-[12.5px] font-medium">26–28 Dec · 3 guests</div>
          </div>
          <Pill {...GREEN}>Approved</Pill>
        </div>
      </div>
    </Window>
  );
}

export function OwnerDocsInboxMock() {
  return (
    <Window title="Documents & inbox">
      <div className="p-4 flex flex-col gap-2" aria-hidden="true">
        {[["Management agreement", "PDF · signed copy on file"], ["Insurance certificate 2026", "PDF · expires Jun 2027"], ["November statement", "PDF · 9 Dec"]].map(([a, b]) => (
          <div key={a} className="rounded-[12px] p-3 flex items-center gap-3" style={{ border: `1px solid ${C.line}` }}>
            <span className="h-8 w-7 rounded-[5px]" style={{ background: C.inset }} />
            <div className="flex-1"><div className="text-[12px] font-medium">{a}</div><div className="text-[10.5px]" style={{ color: C.sub }}>{b}</div></div>
            <span className="text-[10.5px] font-medium" style={{ color: C.indigo }}>Download</span>
          </div>
        ))}
        <div className="rounded-[12px] p-3 mt-1" style={{ background: C.inset }}>
          <div className="text-[10.5px] mb-1.5" style={{ color: C.sub }}>Message from your manager</div>
          <div className="text-[12px] leading-snug">The pool pump is replaced. Invoice is on the December statement.</div>
        </div>
      </div>
    </Window>
  );
}

export function OccupancyByMonthMock() {
  const m = [52, 58, 64, 70, 66, 74, 86, 92, 80, 72, 78, 90];
  return (
    <Window title="Revenue & occupancy">
      <div className="p-4" aria-hidden="true">
        <div className="flex items-center gap-4">
          <MiniRing pct={78} size={86} label="78%" sub="occupied" />
          <div>
            <div className="text-[10.5px]" style={{ color: C.sub }}>Average nightly rate</div>
            <div className="text-[22px] font-medium tracking-[-0.03em]">$412</div>
          </div>
        </div>
        <div className="flex items-end gap-1.5 mt-4" style={{ height: 80 }}>
          {m.map((v, i) => <span key={i} className="flex-1 rounded-[3px]" style={{ height: `${v}%`, background: i === 11 ? C.violet : "#C5CFF7" }} />)}
        </div>
        <div className="flex justify-between text-[9.5px] mt-1" style={{ color: C.sub }}><span>Jan</span><span>Jun</span><span>Dec</span></div>
      </div>
    </Window>
  );
}

/* ---------------- guest app + direct booking ---------------- */

export function BookingWidgetMock() {
  return (
    <Window title="Villa Sora · book direct">
      <div className="p-4 flex flex-col gap-3" aria-hidden="true">
        <div className="h-[120px] rounded-[12px]" style={{ background: "url(/os/villa-pool-2.webp) center/cover" }} />
        <div className="grid grid-cols-2 gap-2">
          {[["Check-in", "21 Dec"], ["Check-out", "26 Dec"], ["Guests", "4"], ["Nights", "5"]].map(([k, v]) => (
            <div key={k} className="rounded-[12px] p-3" style={{ border: `1px solid ${C.line}` }}>
              <div className="text-[10px]" style={{ color: C.sub }}>{k}</div>
              <div className="text-[13px] font-medium">{v}</div>
            </div>
          ))}
        </div>
        <div className="text-[11.5px]">
          {[["5 nights × $690", "$3,450"], ["Cleaning fee", "$80"]].map(([k, v]) => (
            <div key={k} className="flex justify-between py-1" style={{ color: C.sub }}><span>{k}</span><span>{v}</span></div>
          ))}
          <div className="flex justify-between pt-2 text-[14px] font-medium" style={{ borderTop: `1px solid ${C.line}` }}><span>Total</span><span>$3,530</span></div>
        </div>
        <div className="rounded-[12px] p-3 text-center text-[12px] font-medium text-white" style={{ background: C.ink }}>Request to book</div>
      </div>
    </Window>
  );
}

export function BookingHoldMock() {
  return (
    <Window title="Booking hold · BK-2148">
      <div className="p-4 flex flex-col gap-2.5" aria-hidden="true">
        <div className="flex items-center justify-between">
          <span className="text-[13px] font-medium">Held for Anna K.</span>
          <Pill {...AMBER}>Expires in 23 h</Pill>
        </div>
        {[["Dates reserved", true], ["Guest details received", true], ["Deposit by bank transfer", false], ["Confirmed by your team", false]].map(([k, d]) => (
          <div key={k as string} className="flex items-center gap-3 rounded-[12px] p-3" style={{ border: `1px solid ${C.line}` }}>
            <span className="h-5 w-5 rounded-full flex items-center justify-center text-[10px] text-white" style={{ background: d ? C.mint : "#D8D3C9" }}>{d ? "✓" : ""}</span>
            <span className="text-[12px]">{k as string}</span>
          </div>
        ))}
        <div className="text-[10.5px]" style={{ color: C.sub }}>Payments are recorded by your team. Online card payments are coming later.</div>
      </div>
    </Window>
  );
}

export function PhoneCheckInMock() {
  return (
    <PhoneFrame>
      <div className="p-4">
        <div className="text-[10.5px]" style={{ color: C.sub }}>Step 2 of 3</div>
        <div className="text-[18px] font-medium tracking-[-0.02em]">Online check-in</div>
        <div className="mt-3"><Bar pct={66} color={C.indigo} h={5} /></div>
      </div>
      <div className="px-3 pb-3 flex flex-col gap-2">
        {[["Full name", "Anna Keller"], ["ID number", "••••••4821"], ["Arrival time", "Around 14:00"], ["Flight number", "Optional"]].map(([k, v]) => (
          <div key={k} className="rounded-[12px] p-3" style={{ border: `1px solid ${C.line}` }}>
            <div className="text-[10px]" style={{ color: C.sub }}>{k}</div>
            <div className="text-[12px] font-medium">{v}</div>
          </div>
        ))}
        <div className="rounded-[12px] p-3 text-center text-[12px] font-medium text-white" style={{ background: C.ink }}>Continue</div>
      </div>
    </PhoneFrame>
  );
}

export function PhoneConciergeMock() {
  const msg = (me: boolean, t: string) => (
    <div className={`flex ${me ? "justify-end" : ""}`}>
      <div className="max-w-[85%] rounded-[14px] px-3 py-2 text-[11.5px] leading-snug" style={{ background: me ? C.ink : C.inset, color: me ? "#fff" : C.ink }}>{t}</div>
    </div>
  );
  return (
    <PhoneFrame>
      <div className="p-4 pb-2">
        <div className="text-[10.5px]" style={{ color: C.sub }}>Concierge</div>
        <div className="text-[16px] font-medium tracking-[-0.02em]">Villa Sora</div>
      </div>
      <div className="px-3 flex flex-col gap-2 min-h-[330px]">
        {msg(true, "What time is breakfast served?")}
        {msg(false, "Breakfast is served 8–10 am on the terrace. I can order it for tomorrow if you like.")}
        {msg(true, "Yes, for 4 people please.")}
        {msg(false, "Done. I sent the request to the villa team. They will confirm shortly.")}
        <div className="rounded-[12px] p-3 mt-1" style={{ background: "#E3F5EC" }}>
          <div className="text-[11.5px] font-medium">Request sent to team</div>
          <div className="text-[10px]" style={{ color: "#0B7A55" }}>Breakfast · 4 guests · tomorrow</div>
        </div>
      </div>
    </PhoneFrame>
  );
}

export function PhoneServicesMock() {
  return (
    <PhoneFrame>
      <div className="p-4 pb-2">
        <div className="text-[18px] font-medium tracking-[-0.02em]">Services</div>
        <div className="text-[10.5px]" style={{ color: C.sub }}>Requests go to your villa team</div>
      </div>
      <div className="px-3 pb-3 grid grid-cols-2 gap-2">
        {[["Breakfast", "#FFF4D6"], ["Airport pickup", "#E8EDFF"], ["Extra cleaning", "#E3F5EC"], ["Massage", "#F3E8FF"], ["Chef at home", "#ECE9C9"], ["Scooter rental", "#C9D3DD"]].map(([k, bg]) => (
          <div key={k} className="rounded-[12px] p-3 h-[78px] flex items-end text-[11.5px] font-medium" style={{ background: bg }}>{k}</div>
        ))}
        <div className="col-span-2 rounded-[12px] p-3" style={{ border: `1px solid ${C.line}` }}>
          <div className="text-[11.5px] font-medium">Emergency contacts</div>
          <div className="text-[10px]" style={{ color: C.sub }}>Villa manager, doctor, security</div>
        </div>
      </div>
    </PhoneFrame>
  );
}

export function PhoneGuideMock() {
  return (
    <PhoneFrame>
      <div className="h-[110px]" style={{ background: "url(/os/villa-courtyard.webp) center/cover" }} />
      <div className="p-3 flex flex-col gap-2">
        <div className="text-[16px] font-medium tracking-[-0.02em]">House guide</div>
        {[["Wi-Fi", "Network and password"], ["House rules", "Quiet hours, pool, parking"], ["Trash & recycling", "Collection days"], ["Neighborhood", "Cafes, beaches, markets"], ["Check-out", "By 11:00"]].map(([a, b]) => (
          <div key={a} className="rounded-[12px] p-3 flex justify-between" style={{ border: `1px solid ${C.line}` }}>
            <div><div className="text-[12px] font-medium">{a}</div><div className="text-[10.5px]" style={{ color: C.sub }}>{b}</div></div>
            <span style={{ color: C.sub }}>›</span>
          </div>
        ))}
      </div>
    </PhoneFrame>
  );
}

/* ---------------- field app ---------------- */

export function PhoneChecklistMock() {
  const items = [["Strip and replace linen", true], ["Clean bathrooms", true], ["Restock toiletries", true], ["Mop floors", false], ["Check pool and terrace", false], ["Photo of finished room", false]] as const;
  return (
    <PhoneFrame>
      <div className="p-4">
        <div className="text-[10.5px]" style={{ color: C.sub }}>Turnover · Villa Sora</div>
        <div className="text-[18px] font-medium tracking-[-0.02em]">Checklist · 3 of 6</div>
        <div className="mt-3"><Bar pct={50} color={C.mint} h={6} /></div>
      </div>
      <div className="px-3 pb-3 flex flex-col gap-2">
        {items.map(([k, d]) => (
          <div key={k} className="rounded-[12px] p-3 flex items-center gap-3" style={{ border: `1px solid ${C.line}` }}>
            <span className="h-5 w-5 rounded-[6px] flex items-center justify-center text-[11px] text-white" style={{ background: d ? C.mint : "#fff", border: d ? "none" : "1.5px solid #D8D3C9" }}>{d ? "✓" : ""}</span>
            <span className="text-[12px]" style={{ textDecoration: d ? "line-through" : "none", color: d ? C.sub : C.ink }}>{k}</span>
          </div>
        ))}
        <div className="rounded-[12px] p-3 text-center text-[12px] font-medium text-white" style={{ background: C.ink }}>Submit for inspection</div>
      </div>
    </PhoneFrame>
  );
}

export function PhoneTicketMock() {
  return (
    <PhoneFrame>
      <div className="p-4 pb-2">
        <div className="text-[10.5px]" style={{ color: C.sub }}>Report an issue</div>
        <div className="text-[18px] font-medium tracking-[-0.02em]">Villa Kaia</div>
      </div>
      <div className="px-3 pb-3 flex flex-col gap-2">
        <div className="rounded-[12px] p-3" style={{ border: `1px solid ${C.line}` }}>
          <div className="text-[10px]" style={{ color: C.sub }}>What happened</div>
          <div className="text-[12px] font-medium">Pool pump is making a loud noise</div>
        </div>
        <div className="grid grid-cols-3 gap-2">
          <div className="h-[72px] rounded-[10px]" style={{ background: "url(/os/villa-pool.webp) center/cover" }} />
          <div className="h-[72px] rounded-[10px] flex items-center justify-center text-[20px]" style={{ background: C.inset, color: C.sub }}>+</div>
        </div>
        <div className="flex gap-2">
          {["Low", "High", "Urgent"].map((p, i) => <span key={p} className="flex-1 text-center text-[11px] font-medium rounded-full py-1.5" style={{ background: i === 1 ? C.ink : C.inset, color: i === 1 ? "#fff" : C.sub }}>{p}</span>)}
        </div>
        <div className="rounded-[12px] p-3 text-center text-[12px] font-medium text-white" style={{ background: C.ink }}>Send to villa manager</div>
      </div>
    </PhoneFrame>
  );
}

export function PhoneStockMock() {
  return (
    <PhoneFrame>
      <div className="p-4 pb-2">
        <div className="text-[10.5px]" style={{ color: C.sub }}>Inventory</div>
        <div className="text-[18px] font-medium tracking-[-0.02em]">Villa Lumi · linen room</div>
      </div>
      <div className="px-3 pb-3 flex flex-col gap-2">
        {[["Bath towels", "18", C.mint], ["Bed sheets (queen)", "6", C.amber], ["Pool towels", "14", C.mint], ["Toilet paper", "2", C.red]].map(([k, v, c]) => (
          <div key={k as string} className="rounded-[12px] p-3 flex items-center justify-between" style={{ border: `1px solid ${C.line}` }}>
            <div>
              <div className="text-[12px] font-medium">{k as string}</div>
              <div className="text-[10px]" style={{ color: c as string }}>{c === C.red ? "Low, reorder" : c === C.amber ? "Running low" : "In stock"}</div>
            </div>
            <span className="text-[16px] font-medium">{v}</span>
          </div>
        ))}
        <div className="rounded-[12px] p-3 text-center text-[12px] font-medium text-white" style={{ background: C.ink }}>Request restock</div>
      </div>
    </PhoneFrame>
  );
}

export function OfflineBannerMock() {
  return (
    <Window title="Field app · offline">
      <div className="p-4 flex flex-col gap-2.5" aria-hidden="true">
        <div className="rounded-[12px] p-3 flex items-center justify-between" style={{ background: "#FFF4D6" }}>
          <span className="text-[12px] font-medium" style={{ color: "#8A5A00" }}>No signal. Photos are saved on the phone.</span>
        </div>
        {[["Photo · pool pump", "Waiting to upload"], ["Photo · bathroom tiles", "Waiting to upload"], ["Photo · gate light", "Waiting to upload"]].map(([a, b]) => (
          <div key={a} className="rounded-[12px] p-3 flex justify-between text-[12px]" style={{ border: `1px solid ${C.line}` }}>
            <span className="font-medium">{a}</span><span style={{ color: C.sub }}>{b}</span>
          </div>
        ))}
        <div className="rounded-[12px] p-3 flex items-center justify-between" style={{ background: "#E3F5EC" }}>
          <span className="text-[12px] font-medium" style={{ color: "#0B7A55" }}>Back online. Uploading 3 photos…</span>
        </div>
      </div>
    </Window>
  );
}

export function TeamLiveMock() {
  const rows = [["Wayan", "Turnover · Sora", 70, C.amber], ["Putu", "Turnover · Kaia", 40, C.indigo], ["Made", "Night patrol", 100, C.mint], ["Dewi", "Inspection · Ayu", 20, C.violet]] as const;
  return (
    <Window title="Team today">
      <div className="p-4 flex flex-col gap-3" aria-hidden="true">
        {rows.map((r) => (
          <div key={r[0]}>
            <div className="flex justify-between text-[12px] mb-1"><span className="font-medium">{r[0]}</span><span style={{ color: C.sub }}>{r[1]}</span></div>
            <Bar pct={r[2]} color={r[3]} />
          </div>
        ))}
      </div>
    </Window>
  );
}
