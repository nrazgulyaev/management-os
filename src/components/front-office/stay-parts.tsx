import Link from "next/link";
import { ChevronLeft, ChevronRight } from "lucide-react";
import type { Tone } from "@/components/dashboard/work-page";
import { baliDate } from "@/lib/stay-dates";

/** Parts shared by the arrivals, in-house and departures pages. */

/** The day asked for in the address, or today in Bali. */
export function askedDay(param: string | undefined): string {
  return param && /^\d{4}-\d\d-\d\d$/.test(param) && !Number.isNaN(Date.parse(`${param}T00:00:00Z`)) ? param : baliDate();
}

export const shiftDay = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/** "Friday 25 December" */
export const longDay = (iso: string) =>
  new Intl.DateTimeFormat("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }).format(new Date(`${iso}T00:00:00Z`)).replace(",", "");

/** One day back, today, one day on. */
export function DayStep({ path, day }: { path: string; day: string }) {
  return (
    <nav className="work-step" aria-label="Choose the day">
      <Link href={`${path}?date=${shiftDay(day, -1)}`} aria-label="Previous day">
        <ChevronLeft width={18} height={18} aria-hidden />
      </Link>
      <Link href={path}>Today</Link>
      <Link href={`${path}?date=${shiftDay(day, 1)}`} aria-label="Next day">
        <ChevronRight width={18} height={18} aria-hidden />
      </Link>
    </nav>
  );
}

export interface Step {
  label: string;
  value: string;
  tone: Tone;
}

/** What has to be true before the guest can walk in or leave, in order. */
export function StaySteps({ steps }: { steps: Step[] }) {
  return (
    <ol className="stay-steps">
      {steps.map((s) => (
        <li key={s.label} data-tone={s.tone}>
          <span>{s.label}</span>
          <b>{s.value}</b>
        </li>
      ))}
    </ol>
  );
}

/** Photo, the guest, the steps and the buttons of one stay. */
export function StayPanel({
  photo,
  villa,
  corner,
  href,
  guest,
  meta,
  vip,
  steps,
  extra,
  children,
}: {
  photo?: string;
  villa: string;
  /** Short words on the photo, next to the villa. */
  corner?: string;
  href: string;
  guest: string;
  meta: string;
  vip?: boolean;
  steps: Step[];
  extra?: React.ReactNode;
  /** Buttons. */
  children?: React.ReactNode;
}) {
  return (
    <li className="stay-panel">
      <div className="shot" style={photo ? { backgroundImage: `url(${JSON.stringify(photo)})` } : undefined}>
        {vip && <span className="vip">VIP</span>}
        <span className="glass">
          <b>{villa}</b>
          {corner && <span>{corner}</span>}
        </span>
      </div>
      <div className="body">
        <div className="top">
          <div className="who">
            <h3>
              <Link href={href}>{guest}</Link>
            </h3>
            <p>{meta}</p>
          </div>
          {children && <div className="acts">{children}</div>}
        </div>
        <StaySteps steps={steps} />
        {extra}
      </div>
    </li>
  );
}
