import type { Metadata } from "next";
import { osPageMetadata } from "@/lib/os-site/metadata";
import Link from "next/link";
import { DemoForm } from "@/components/os-site/pages/demo-form";
import { Eyebrow, TwoTone } from "@/components/os-site/primitives";
import { demoDays } from "@/lib/os-site/demo-times";
import { OS_ROUTES } from "@/components/os-site/site-nav";

export const metadata: Metadata = osPageMetadata("/demo", {
  title: "Book a demo",
  description:
    "A 30-minute walkthrough of Arconique OS on a sample portfolio, with time for your questions. We reply within one business day.",
});

const AGENDA = [
  { t: "Your setup, in two minutes", d: "How many villas or projects you run, and where the work gets stuck today." },
  { t: "The product on a sample portfolio", d: "Bookings and turnovers, owner statements, or budget, sales and investors — whichever fits you." },
  { t: "The portals your people use", d: "What owners, investors, buyers, guests and field staff each see." },
  { t: "Pricing and the trial", d: "Which plan fits, and how to try it free for 14 days with no card." },
];

export default async function DemoPage({
  searchParams,
}: {
  searchParams: Promise<{ sent?: string; product?: string }>;
}) {
  const sp = await searchParams;
  return (
    <>
      <section className="pt-10 md:pt-16">
        <div className="osx-wrap">
          <div className="flex flex-col items-start gap-6 max-w-[900px]">
            <Eyebrow>Book a demo</Eyebrow>
            <TwoTone as="h1" muted="See it on a real workflow." strong="30 minutes, no slides." />
            <p className="osx-lead m-0">
              Choose a day and time and tell us a little about your portfolio. We confirm by email and show you the product on a video call.
            </p>
          </div>
        </div>
      </section>

      <section className="osx-section" style={{ paddingTop: 48 }}>
        <div className="osx-wrap grid grid-cols-1 gap-10 lg:grid-cols-[1.25fr_1fr] lg:gap-14">
          <DemoForm kind="demo" sent={sp.sent === "1"} product={sp.product} days={demoDays(new Date())} />

          <aside className="flex flex-col gap-6">
            <div className="osx-tint-sky rounded-[var(--os-radius)] p-7">
              <h2 className="osx-h3">What we&apos;ll show you in 30 minutes</h2>
              <ol className="m-0 mt-6 p-0 list-none flex flex-col gap-5">
                {AGENDA.map((a, i) => (
                  <li key={a.t} className="flex gap-4">
                    <span className="osx-num shrink-0">{i + 1}</span>
                    <div>
                      <p className="m-0 font-medium text-[15px]">{a.t}</p>
                      <p className="m-0 mt-1 text-[14px] leading-relaxed" style={{ color: "var(--os-ink-2)" }}>{a.d}</p>
                    </div>
                  </li>
                ))}
              </ol>
            </div>
            <div className="osx-card p-7">
              <h2 className="osx-h3">Prefer to look around yourself?</h2>
              <p className="osx-body mt-2 mb-5">Start the 14-day free trial. No credit card, and your data stays yours.</p>
              <Link href={OS_ROUTES.trial} className="osx-btn osx-btn-light">Start free trial</Link>
            </div>
          </aside>
        </div>
      </section>
    </>
  );
}
