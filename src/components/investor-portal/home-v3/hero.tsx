import Link from "next/link";
import { usdShort } from "@/features/investor-portal/investor-home-math";

interface HeroProps {
  investorName: string;
  projectsCount: number;
  projectLabel: string | null;
  committed: bigint;
  drawn: bigint;
  navExposure: bigint;
  distributed: bigint;
  avgProfitSharePct: number | null;
  insight: string;
}

/** Photo hero: real committed / drawn capital only. White text sits on the dark photo overlay. */
export function HomeHero(p: HeroProps) {
  const tiles: { k: string; v: string }[] = [
    { k: "Committed", v: p.committed > 0n ? usdShort(p.committed) : "—" },
    { k: "Worth today", v: p.navExposure > 0n ? usdShort(p.navExposure) : "—" },
    { k: "Received", v: p.distributed > 0n ? usdShort(p.distributed) : "—" },
  ];
  if (p.avgProfitSharePct != null) {
    tiles.push({ k: "Avg profit share", v: `${p.avgProfitSharePct.toFixed(1)}%` });
  }
  return (
    <section
      aria-labelledby="inv-hero-h"
      className="text-white flex flex-col justify-between gap-6"
      style={{
        minHeight: 380,
        borderRadius: 26,
        padding: "clamp(20px,3vw,36px)",
        boxSizing: "border-box",
        backgroundImage:
          "linear-gradient(180deg, rgba(25,30,20,0.18) 0%, rgba(25,30,20,0.72) 100%), url(/os/project-aerial.webp)",
        backgroundSize: "cover",
        backgroundPosition: "center",
        backgroundColor: "#2C3519",
      }}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <span className="tx-glass text-[13px] font-medium rounded-full px-3.5 py-2 min-w-0">
          {p.projectsCount} {p.projectsCount === 1 ? "project" : "projects"}
          {p.projectLabel ? ` · ${p.projectLabel}` : ""}
        </span>
        <Link
          href="/investor-portal/q4-brief"
          className="tx-glass inline-flex items-center rounded-full px-4 text-[13.5px] font-medium text-white"
          style={{ minHeight: 44 }}
        >
          Quarter report
        </Link>
      </div>
      <div className="flex flex-wrap items-end justify-between gap-5">
        <div className="min-w-0">
          <div className="text-[14px]" style={{ opacity: 0.95 }}>
            Your position, {p.investorName.split(" ")[0]}
          </div>
          <h1
            id="inv-hero-h"
            className="tx-serif m-0 mt-2"
            style={{ fontSize: "clamp(40px,7vw,88px)", lineHeight: 1.05, overflowWrap: "anywhere" }}
          >
            {p.drawn > 0n ? usdShort(p.drawn) : "$0"} <em>invested</em>
          </h1>
          <p className="m-0 mt-3 text-[14px] max-w-[52ch]" style={{ opacity: 0.95 }}>
            {p.committed > 0n ? `of ${usdShort(p.committed)} committed. ` : ""}
            {p.insight}
          </p>
        </div>
        <div className="hero-figs flex flex-wrap gap-2.5">
          {tiles.map((t) => (
            <div key={t.k} className="tx-glass rounded-[16px] px-4 py-3" style={{ minWidth: 112 }}>
              <div className="text-[12px]" style={{ opacity: 0.95 }}>{t.k}</div>
              <div className="tx-serif text-[28px] leading-[1.1]">{t.v}</div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
