import type { Metadata } from "next";
import { osPageMetadata } from "@/lib/os-site/metadata";
import { Eyebrow, FinalCta, SectionHead, TintCard, TwoTone, type Tint } from "@/components/os-site/primitives";

export const metadata: Metadata = osPageMetadata("/security", {
  title: "Security & data",
  description:
    "How Arconique OS protects company data: per-company isolation, role-based permissions, two-factor sign-in, login throttling, encrypted integration credentials and an append-only audit log.",
});

const PILLARS: { tint: Tint; title: string; body: string }[] = [
  {
    tint: "sky",
    title: "Your company's data stays yours",
    body: "Every record belongs to one company workspace, and every read and write is scoped to it on the server. Our build pipeline runs an automated tenancy check that blocks new database code which skips that scoping.",
  },
  {
    tint: "lemon",
    title: "Roles and permissions",
    body: "Access is granted by role: director, operations, property and booking managers, finance, accountants, concierge, housekeeping, technicians and more. Each role sees and changes only what its permission set allows. Owners, investors and buyers get their own portals, limited to their own records.",
  },
  {
    tint: "sand",
    title: "Two-factor sign-in",
    body: "Users can enrol an authenticator app (standard time-based one-time codes, as used by Google Authenticator and 1Password) and receive recovery codes. Admins can manage two-factor settings for their team.",
  },
  {
    tint: "paper",
    title: "Protection against password guessing",
    body: "Sign-in attempts are throttled per email and per IP address over a rolling window, and failed and successful attempts are recorded. Users and admins can review recent login activity.",
  },
  {
    tint: "paper",
    title: "Encrypted integration credentials",
    body: "Keys and credentials for connected services — payment, banking, marketing and channel connections — are stored encrypted at rest with AES-256-GCM, not as plain text.",
  },
  {
    tint: "paper",
    title: "An audit log that only grows",
    body: "Important actions are written to an append-only audit log that records who did what and when. Entries are never edited after the fact.",
  },
];

export default function SecurityPage() {
  return (
    <>
      <section className="pt-10 md:pt-16">
        <div className="osx-wrap">
          <div className="flex flex-col items-start gap-6 max-w-[900px]">
            <Eyebrow>Security &amp; data</Eyebrow>
            <TwoTone as="h1" muted="Your portfolio is sensitive." strong="We treat it that way." />
            <p className="osx-lead m-0">
              Owner statements, investor capital and guest details live in Arconique OS. This page describes the protections that are built into the product today.
            </p>
          </div>
        </div>
      </section>

      <section className="osx-section">
        <div className="osx-wrap">
          <SectionHead eyebrow="What is built in" muted="Controls you can" strong="rely on." />
          <div className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3">
            {PILLARS.map((p, i) => (
              <TintCard key={p.title} tint={p.tint} num={i + 1} title={p.title}>
                {p.body}
              </TintCard>
            ))}
          </div>
        </div>
      </section>

      <section className="osx-section" style={{ background: "#fff" }}>
        <div className="osx-wrap grid grid-cols-1 gap-10 lg:grid-cols-[1fr_1.3fr] lg:gap-16">
          <div>
            <div className="mb-5"><Eyebrow dot={false}>Platform staff access</Eyebrow></div>
            <h2 className="osx-h2">
              <span className="osx-mute">Support access is</span>
              <br />
              limited and recorded.
            </h2>
          </div>
          <div className="flex flex-col gap-5">
            <p className="osx-lead m-0" style={{ maxWidth: 640 }}>
              When Arconique staff need to see a workspace to help you, they do it through an impersonation session, not a shared password.
            </p>
            <ul className="m-0 p-0 list-none flex flex-col gap-3">
              {[
                "Every session is stored with the operator, the company and the start and end time.",
                "Sessions expire automatically after at most one hour.",
                "Platform-level admin tools are restricted to an explicit allowlist of staff accounts.",
              ].map((t) => (
                <li key={t} className="flex gap-3 text-[15px]">
                  <span aria-hidden="true" className="mt-[8px] h-1.5 w-1.5 shrink-0 rounded-full" style={{ background: "var(--os-ink)" }} />
                  <span>{t}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </section>

      <section className="osx-section">
        <div className="osx-wrap">
          <div className="osx-card p-8 md:p-12 grid grid-cols-1 gap-6 md:grid-cols-[1fr_2fr] md:items-center">
            <h2 className="osx-h3" style={{ fontSize: 26 }}>Security questionnaires and special requirements</h2>
            <p className="osx-body m-0">
              We do not publish certifications, uptime guarantees or data-residency commitments on this page. If your procurement team needs specifics, ask us during a demo or through the contact form and we will answer in writing.
            </p>
          </div>
        </div>
      </section>

      <FinalCta muted="Questions about your data?" strong="Ask us in a demo." />
    </>
  );
}
