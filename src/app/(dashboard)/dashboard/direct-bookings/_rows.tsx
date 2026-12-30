import Link from "next/link";
import { StateDot, VillaThumb } from "@/components/dashboard/work-page";
import type { Said } from "@/features/direct-booking/words";
import { actorSaid, eventSaid, nightsSaid, sum } from "@/features/direct-booking/words";
import { priceParts } from "@/features/booking-site/pure";
import { stayDay, stayMoment } from "@/lib/stay-dates";

export const HOME = "/dashboard/direct-bookings";
export const CRUMB = { href: HOME, label: "Direct bookings" };

export const stayWhen = (s: { checkIn: string; checkOut: string; nights: number }) => `${stayDay(s.checkIn)} to ${stayDay(s.checkOut)}, ${nightsSaid(s.nights)}`;

/** One stay on a line: villa photo, who, dates, a sum or a time, the state and what can be done. */
export function StayRow({
  photo,
  code,
  href,
  title,
  sub,
  main,
  mainSub,
  late,
  said,
  past,
  menu,
}: {
  photo?: string;
  code: string | null;
  href: string;
  title: string;
  sub: React.ReactNode;
  main?: React.ReactNode;
  mainSub?: React.ReactNode;
  late?: boolean;
  said: Said;
  past?: boolean;
  menu?: React.ReactNode;
}) {
  return (
    <li data-past={past || undefined}>
      <VillaThumb url={photo} code={code} />
      <div className="who">
        <Link href={href}>{title}</Link>
        <small>{sub}</small>
      </div>
      <div className="when">
        <b data-late={late || undefined}>{main}</b>
        <small>{mainSub}</small>
      </div>
      <StateDot tone={said.tone}>{said.label}</StateDot>
      {menu && <div className="menu">{menu}</div>}
    </li>
  );
}

/** A list cut into what waits, what is done and what is over. Old rows stay folded. */
export function Groups({ groups }: { groups: { title: string; rows: React.ReactNode[]; folded?: boolean }[] }) {
  return groups
    .filter((g) => g.rows.length > 0)
    .map((g) =>
      g.folded ? (
        <details key={g.title} className="work-group">
          <summary>
            {g.title} <span>{g.rows.length}</span>
          </summary>
          <ul className="stays repairs direct">{g.rows}</ul>
        </details>
      ) : (
        <section key={g.title} className="work-group">
          <h3>
            {g.title} <span>{g.rows.length}</span>
          </h3>
          <ul className="stays repairs direct">{g.rows}</ul>
        </section>
      ),
    );
}

export const LinkBack = ({ href, children }: { href: string; children: React.ReactNode }) => (
  <p className="work-filter">
    <span>Only a part is shown.</span>
    <Link href={href}>{children}</Link>
  </p>
);

/** One stay on its own page: photo, guest, dates by night, price, and what to do now. */
export function StayCase({
  photo,
  villa,
  code,
  title,
  facts,
  said,
  price,
  priceSub,
  due,
  stay,
  actions,
}: {
  photo?: string;
  villa: string;
  code: string | null;
  title: string;
  facts: string[];
  said: Said;
  price: string;
  priceSub: string;
  due?: boolean;
  stay: { checkIn: string; checkOut: string; nights: number } | null;
  actions?: React.ReactNode;
}) {
  return (
    <section className="case">
      <div className="shot" style={photo ? { backgroundImage: `url(${JSON.stringify(photo)})` } : undefined}>
        <p className="glass">
          <b>{villa}</b>
          <span>{code}</span>
        </p>
      </div>
      <div className="body">
        <div className="top">
          <div>
            <h1>{title}</h1>
            <p>
              <StateDot tone={said.tone}>{said.label}</StateDot>
              {facts.map((f) => (
                <span key={f}>{f}</span>
              ))}
            </p>
          </div>
          <div className="sum">
            <b>{price}</b>
            <span data-due={due || undefined}>{priceSub}</span>
          </div>
        </div>
        {stay && <div className="span">
          <div>
            <small>Arrives</small>
            <b>{stayDay(stay.checkIn)}</b>
          </div>
          <div className="run">
            <i aria-hidden>
              {Array.from({ length: Math.min(stay.nights, 21) }, (_, n) => (
                <u key={n} />
              ))}
            </i>
            {nightsSaid(stay.nights)}
          </div>
          <div>
            <small>Leaves</small>
            <b>{stayDay(stay.checkOut)}</b>
          </div>
        </div>}
        {actions && <div className="acts direct-acts">{actions}</div>}
      </div>
    </section>
  );
}

export const Crumbs = ({ links }: { links: { href: string; label: string }[] }) => (
  <nav className="case-crumb" aria-label="Where you are">
    {links.map((l) => (
      <Link key={l.href} href={l.href}>
        {l.label}
      </Link>
    ))}
  </nav>
);

interface NightPrice {
  date: string;
  rateMinor: string;
}

/** The price by night, as it was shown to the guest. Neighbouring nights with one price are one line. */
export function PriceLines({ snapshot, totalMinor, currency }: { snapshot: unknown; totalMinor: bigint; currency: string }) {
  const raw = (snapshot as { nightly?: unknown } | null)?.nightly;
  const nightly = (Array.isArray(raw) ? raw : []).filter((n): n is NightPrice => typeof n?.date === "string" && /^\d+$/.test(String(n?.rateMinor)));
  const runs: { from: string; to: string; n: number; rate: bigint }[] = [];
  for (const n of nightly) {
    const rate = BigInt(n.rateMinor);
    const last = runs.at(-1);
    if (last && last.rate === rate) {
      last.to = n.date;
      last.n += 1;
    } else runs.push({ from: n.date, to: n.date, n: 1, rate });
  }
  const listed = runs.reduce((t, r) => t + r.rate * BigInt(r.n), 0n);
  const { couponCode, offer } = priceParts(snapshot, totalMinor);
  const off = listed - totalMinor;
  return (
    <>
      {runs.length > 0 && (
        <ul className="money-lines">
          {runs.map((r) => (
            <li key={r.from}>
              <div>
                <b>{r.n === 1 ? stayDay(r.from) : `${stayDay(r.from)} to ${stayDay(r.to)}`}</b>
                <small>
                  {nightsSaid(r.n)} at {sum(r.rate, currency)}
                </small>
              </div>
              <span>{sum(r.rate * BigInt(r.n), currency)}</span>
            </li>
          ))}
          {off > 0n && (
            <li>
              <div>
                <b>{offer ? "Personal offer" : couponCode ? `Coupon ${couponCode}` : "Discount"}</b>
              </div>
              <span>{sum(-off, currency)}</span>
            </li>
          )}
        </ul>
      )}
      <p className="money-total">
        The guest pays <b>{sum(totalMinor, currency)}</b>
      </p>
    </>
  );
}

export function History({ events }: { events: { id: string; eventType: string; actorType: string; message: string | null; createdAt: Date }[] }) {
  if (events.length === 0) return <p className="case-none">Nothing has happened yet.</p>;
  return (
    <ol className="stays entries direct-past">
      {events.map((e) => (
        <li key={e.id}>
          <div className="who">
            <b>{eventSaid(e.eventType)}</b>
            <small>{[actorSaid(e.actorType), e.message].filter(Boolean).join(": ")}</small>
          </div>
          <small>{stayMoment(e.createdAt)}</small>
        </li>
      ))}
    </ol>
  );
}
