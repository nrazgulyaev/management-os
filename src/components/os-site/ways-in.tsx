import Link from "next/link";
import { OS_ROUTES, SIGN_IN, trialHref } from "./site-nav";

/** The three things a visitor can do here: book a demo, start a trial, log in. */
export function WaysIn() {
  return (
    <section className="osx-section-tight" aria-labelledby="ways-in">
      <div className="osx-wrap">
        <h2 id="ways-in" className="sr-only">Book a demo, start a trial or log in</h2>
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-[1.15fr_1fr_1fr]">
          <div className="osx-tint-ink rounded-[var(--os-radius)] p-7 md:p-8 flex flex-col gap-4">
            <h3 className="text-[30px] leading-[1.05] tracking-[-0.035em] font-medium m-0">Book a demo</h3>
            <p className="m-0 text-[15px] leading-relaxed" style={{ color: "rgba(255,255,255,0.72)" }}>
              Pick a day and time. In 30 minutes we show you the system on a sample portfolio and
              answer your questions.
            </p>
            <Link href={OS_ROUTES.demo} className="osx-btn osx-btn-light self-start mt-auto">
              Choose a time <span aria-hidden="true">→</span>
            </Link>
          </div>

          <div className="osx-tint-lemon rounded-[var(--os-radius)] p-7 md:p-8 flex flex-col gap-4">
            <h3 className="text-[30px] leading-[1.05] tracking-[-0.035em] font-medium m-0">Try it free</h3>
            <p className="m-0 text-[15px] leading-relaxed" style={{ color: "var(--os-ink-2)" }}>
              14 days, no credit card. Your workspace opens right after sign-up.
            </p>
            <div className="osx-ways mt-auto">
              <Link href={trialHref("mgmt")}>Try Management OS <span aria-hidden="true">→</span></Link>
              <Link href={trialHref("dev")}>Try Development OS <span aria-hidden="true">→</span></Link>
              <Link href={trialHref("both")}>Try both <span aria-hidden="true">→</span></Link>
            </div>
          </div>

          <div className="osx-tint-sky rounded-[var(--os-radius)] p-7 md:p-8 flex flex-col gap-4">
            <h3 className="text-[30px] leading-[1.05] tracking-[-0.035em] font-medium m-0">Log in</h3>
            <p className="m-0 text-[15px] leading-relaxed" style={{ color: "var(--os-ink-2)" }}>
              Two separate systems, each with its own sign-in.
            </p>
            <div className="osx-ways mt-auto">
              {SIGN_IN.map((s) => (
                <a key={s.key} href={s.href}>
                  <span>
                    {s.name}
                    <span className="block text-[13px] font-normal" style={{ color: "var(--os-ink-2)" }}>{s.who}</span>
                  </span>
                  <span aria-hidden="true">→</span>
                </a>
              ))}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
