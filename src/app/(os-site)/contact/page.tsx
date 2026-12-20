import type { Metadata } from "next";
import { osPageMetadata } from "@/lib/os-site/metadata";
import Link from "next/link";
import { DemoForm } from "@/components/os-site/pages/demo-form";
import { Eyebrow, TwoTone } from "@/components/os-site/primitives";
import { OS_ROUTES } from "@/components/os-site/site-nav";

export const metadata: Metadata = osPageMetadata("/contact", {
  title: "Contact",
  description: "Questions about Arconique OS, pricing or Enterprise plans? Send us a message and we will reply within one business day.",
});

export default async function ContactPage({
  searchParams,
}: {
  searchParams: Promise<{ sent?: string }>;
}) {
  const sp = await searchParams;
  return (
    <>
      <section className="pt-10 md:pt-16">
        <div className="osx-wrap">
          <div className="flex flex-col items-start gap-6 max-w-[900px]">
            <Eyebrow>Contact</Eyebrow>
            <TwoTone as="h1" muted="Questions, pricing, Enterprise?" strong="Talk to a person." />
            <p className="osx-lead m-0">
              Send us a note and we will reply within one business day.
            </p>
          </div>
        </div>
      </section>

      <section className="osx-section" style={{ paddingTop: 48 }}>
        <div className="osx-wrap grid grid-cols-1 gap-10 lg:grid-cols-[1.25fr_1fr] lg:gap-14">
          <DemoForm kind="contact" sent={sp.sent === "1"} />
          <aside className="flex flex-col gap-6">
            <div className="osx-tint-lemon rounded-[var(--os-radius)] p-7">
              <h2 className="osx-h3">Email</h2>
              <p className="osx-body mt-2 mb-3" style={{ color: "var(--os-ink-2)" }}>
                Prefer your own mail client?
              </p>
              <a className="osx-link" href="mailto:hello@arconique.com">hello@arconique.com</a>
            </div>
            <div className="osx-card p-7">
              <h2 className="osx-h3">Want a walkthrough instead?</h2>
              <p className="osx-body mt-2 mb-5">Book 30 minutes and we will show you the product on a sample portfolio.</p>
              <Link href={OS_ROUTES.demo} className="osx-btn osx-btn-dark">Book a demo</Link>
            </div>
            <div className="osx-card p-7">
              <h2 className="osx-h3">Already a customer?</h2>
              <p className="osx-body mt-2 mb-5">Sign in to your workspace.</p>
              <Link href={OS_ROUTES.login} className="osx-btn osx-btn-light">Log in</Link>
            </div>
          </aside>
        </div>
      </section>
    </>
  );
}
