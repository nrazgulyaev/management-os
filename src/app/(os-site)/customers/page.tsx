import type { Metadata } from "next";
import { osPageMetadata } from "@/lib/os-site/metadata";
import { Chip, CtaPair, Eyebrow, FinalCta, SectionHead, TwoTone } from "@/components/os-site/primitives";
import { caseStudies } from "@/lib/mock/case-studies";

export const metadata: Metadata = osPageMetadata("/customers", {
  title: "Customers",
  description:
    "Arconique runs its own villa projects and management on Arconique OS. Sample case studies show how pooled, hybrid and individual ownership models run on the same software.",
});

const TINTS = ["osx-tint-sky", "osx-tint-lemon", "osx-tint-sand"];

export default function CustomersPage() {
  return (
    <>
      <section className="pt-10 md:pt-16">
        <div className="osx-wrap">
          <div className="flex flex-col items-start gap-6 max-w-[900px]">
            <Eyebrow>Customers</Eyebrow>
            <TwoTone as="h1" muted="Built by an operator." strong="Proven on our own villas." />
            <p className="osx-lead m-0">
              Arconique develops villa projects and runs a management company in Bali. Both run on the software we sell, so every workflow in it has already met a real site, a real owner and a real guest.
            </p>
            <CtaPair />
          </div>
        </div>
      </section>

      <section className="osx-section-tight">
        <div className="osx-wrap grid grid-cols-1 gap-8 md:grid-cols-[1fr_2fr] md:items-center">
          <p className="text-[15px] font-medium m-0">Why it matters</p>
          <p className="text-[22px] md:text-[26px] leading-[1.3] tracking-[-0.02em] m-0">
            We are our own first customer. If a statement is wrong or a turnover is missed, it is our owner on the phone —
            <span className="osx-mute"> so we fix the software, not the excuse.</span>
          </p>
        </div>
      </section>

      <section className="osx-section" style={{ background: "#fff" }}>
        <div className="osx-wrap">
          <SectionHead
            eyebrow="Sample case studies"
            muted="Three ownership models."
            strong="One operating system."
            lead="These are sample portfolios used to model how the platform runs different structures. Figures are modelled targets, not audited results."
          />
          <div className="flex flex-col gap-6">
            {caseStudies.map((s, i) => (
              <article
                id={s.slug}
                key={s.slug}
                className={`${TINTS[i % TINTS.length]} rounded-[var(--os-radius-lg)] p-7 md:p-12 grid grid-cols-1 gap-10 lg:grid-cols-[1.4fr_1fr]`}
                style={{ scrollMarginTop: 96 }}
              >
                <div className="flex flex-col gap-5">
                  <div className="flex flex-wrap gap-2">
                    <Chip>{s.eyebrow}</Chip>
                    {s.status ? <Chip tone="soon">{s.status}</Chip> : null}
                  </div>
                  <h3 className="text-[30px] md:text-[38px] leading-[1.08] tracking-[-0.035em] font-medium m-0">{s.title}</h3>
                  <p className="m-0 text-[16px] leading-relaxed" style={{ color: "var(--os-ink-2)" }}>{s.excerpt}</p>
                  <dl className="m-0 mt-2 grid grid-cols-1 gap-5 sm:grid-cols-2">
                    {s.model ? <Fact label="Model" value={s.model} /> : null}
                    {s.focus ? <Fact label="Operations focus" value={s.focus} /> : null}
                    {s.thesis ? <Fact label="Thesis" value={s.thesis} wide /> : null}
                    {s.reportingAngle ? <Fact label="Reporting" value={s.reportingAngle} wide /> : null}
                  </dl>
                </div>
                <div className="rounded-[var(--os-radius)] p-7 flex flex-col justify-between gap-8" style={{ background: "rgba(255,255,255,0.72)" }}>
                  <div className="osx-small">{s.project}</div>
                  <div>
                    <div className="text-[34px] md:text-[40px] leading-[1.05] tracking-[-0.04em] font-medium">{s.metric}</div>
                    <div className="osx-small mt-2">{s.metricLabel ?? "Modelled metric"}</div>
                  </div>
                </div>
              </article>
            ))}
          </div>
        </div>
      </section>

      <FinalCta muted="Want to see your structure modelled?" strong="Book a 30-minute demo." />
    </>
  );
}

function Fact({ label, value, wide = false }: { label: string; value: string; wide?: boolean }) {
  return (
    <div className={wide ? "sm:col-span-2" : undefined}>
      <dt className="osx-small font-medium" style={{ color: "var(--os-ink-2)" }}>{label}</dt>
      <dd className="m-0 mt-1 text-[15px] leading-relaxed">{value}</dd>
    </div>
  );
}
