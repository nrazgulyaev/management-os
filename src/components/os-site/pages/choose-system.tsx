/**
 * os.arconique.com/login: the website has no accounts, so this page sends
 * people to the sign-in of their own system.
 */
import Link from "next/link";
import { Eyebrow, TwoTone } from "../primitives";
import { OS_ROUTES, SIGN_IN } from "../site-nav";

const TINT = { mgmt: "osx-tint-sky", dev: "osx-tint-sand" } as const;
const DOES = {
  mgmt: "Bookings, housekeeping, maintenance, guests and owner statements.",
  dev: "Budgets, construction, sales, investors and buyers.",
} as const;

export function ChooseSystem({ notice }: { notice?: string | null }) {
  return (
    <>
      <section className="pt-10 md:pt-16">
        <div className="osx-wrap flex flex-col items-start gap-6">
          <Eyebrow dot={false}>Log in</Eyebrow>
          <TwoTone as="h1" muted="Welcome back." strong="Choose your system." />
          {notice ? <p role="status" className="osx-chip osx-live m-0 text-[14px]">{notice}</p> : null}
        </div>
      </section>

      <section className="osx-section" style={{ paddingTop: 48 }}>
        <div className="osx-wrap">
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
            {SIGN_IN.map((s) => (
              <div key={s.key} className={`${TINT[s.key]} rounded-[var(--os-radius-lg)] p-7 md:p-10 flex flex-col gap-6`}>
                <div>
                  <h2 className="text-[34px] md:text-[42px] leading-none tracking-[-0.04em] font-medium m-0">{s.name}</h2>
                  <p className="mt-4 mb-0 text-[15.5px] leading-relaxed" style={{ color: "var(--os-ink-2)" }}>{DOES[s.key]}</p>
                </div>
                <div className="mt-auto flex flex-col items-start gap-3">
                  <a href={s.href} className="osx-btn osx-btn-dark">
                    Log in to {s.name} <span aria-hidden="true">→</span>
                  </a>
                  <span className="text-[13px]" style={{ color: "var(--os-ink-2)" }}>{s.host}</span>
                </div>
                <p className="m-0 pt-5 text-[14.5px] leading-relaxed" style={{ borderTop: "1px solid rgba(20,20,20,0.14)" }}>
                  {s.portals.length > 1 ? "You are a client? Log in as " : "You own a villa? Log in as "}
                  {s.portals.map((p, i) => (
                    <span key={p.href}>
                      {i > 0 ? " or " : null}
                      <a href={p.href} className="osx-link">{p.label.toLowerCase()}</a>
                    </span>
                  ))}
                  .
                </p>
              </div>
            ))}
          </div>

          <div className="mt-10 grid grid-cols-1 gap-8 md:grid-cols-2">
            <p className="osx-body m-0">
              <strong className="font-medium" style={{ color: "var(--os-ink)" }}>Staying in a villa?</strong>{" "}
              Guests need no account. Open the personal link from your booking message.
            </p>
            <p className="osx-body m-0">
              <strong className="font-medium" style={{ color: "var(--os-ink)" }}>No account yet?</strong>{" "}
              <Link href={OS_ROUTES.trial} className="osx-link">Start a 14-day free trial</Link> or{" "}
              <Link href={OS_ROUTES.demo} className="osx-link">book a demo</Link>.
            </p>
          </div>
        </div>
      </section>
    </>
  );
}
