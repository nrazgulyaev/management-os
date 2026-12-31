import * as React from "react";
import Link from "next/link";
import { ConciergeBell, Download, Inbox, KeyRound, LifeBuoy, MapPin, Navigation, Phone, ReceiptText, ScrollText, BookOpen, Wifi } from "lucide-react";
import { GlassStat, PortalHeading } from "@/components/layout/portal-page-header";
import { DriverCard } from "@/components/stay/driver-card";
import { formatCoordinates, googleDirectionsUrl, type LatLng } from "@/features/villas/geo";
import { nightsBetween, stayDay, stayPhase } from "@/lib/stay-dates";

/** First screen of the guest cabinet: the villa, the next step, everything else. */
export function StayHome({
  basePath,
  villaName,
  villaKnownFrom = null,
  place,
  guestName,
  photoUrl,
  checkIn,
  checkOut,
  checkInTime,
  checkOutTime,
  today,
  wifiName,
  hasOrders = true,
  coordinates = null,
  driverAddress = null,
  phone = null,
  checkInState = "todo",
  children,
}: {
  basePath: string;
  villaName: string;
  /** While the villa may still change: the day it is final. `villaName` is then the name of the type. */
  villaKnownFrom?: string | null;
  place?: string | null;
  guestName?: string | null;
  /** The villa's own photo; a house photo stands in when there is none. */
  photoUrl?: string | null;
  checkIn: string;
  checkOut: string;
  checkInTime: string;
  checkOutTime: string;
  /** Today in Bali, YYYY-MM-DD. */
  today: string;
  wifiName?: string | null;
  hasOrders?: boolean;
  /** Where the villa is; without it there are no directions. */
  coordinates?: LatLng | null;
  driverAddress?: string | null;
  /** The villa's team. */
  phone?: string | null;
  /** Online check-in: to do, sent and not approved yet, approved, or the door code can be seen. */
  checkInState?: "todo" | "sent" | "approved" | "key";
  /** Suggestions for this stay. */
  children?: React.ReactNode;
}) {
  const phase = stayPhase(checkIn, checkOut, today);
  const wait = nightsBetween(today, checkIn);
  const left = nightsBetween(today, checkOut);
  const checkInHref = `${basePath}/check-in`;
  const key = { href: checkInHref, label: "See your door code" };
  const next = {
    before: checkInState !== "todo" ? {
      title: wait === 1 ? "You arrive tomorrow" : `${wait} days until you arrive`,
      text: checkInState === "sent" ? "We have your check-in and are looking at it." : `You are checked in. Your door code appears on ${stayDay(checkIn)}.`,
      href: checkInHref,
      label: "Open your check-in",
    } : {
      title: wait === 1 ? "You arrive tomorrow" : `${wait} days until you arrive`,
      text: "Check in online now and you get the key without paperwork at the door.",
      href: `${basePath}/check-in`,
      label: "Check in online",
    },
    arrival: checkInState === "key" ? {
      title: "Welcome, the villa is ready",
      text: "Your door code is waiting for you.",
      ...key,
    } : checkInState !== "todo" ? {
      title: "Welcome, it is arrival day",
      text: checkInState === "sent" ? "We have your check-in and are looking at it. The door code appears there." : `We are preparing the villa, usually until ${checkInTime}. The door code appears when it is ready.`,
      href: checkInHref,
      label: "Open your check-in",
    } : {
      title: "Welcome, it is arrival day",
      text: `The villa is ready from ${checkInTime}. Finish the online check-in to see your door code.`,
      href: `${basePath}/check-in`,
      label: "Check-in and door code",
    },
    stay: {
      title: left === 1 ? "You leave tomorrow" : `${left} nights left`,
      text: "Breakfast, a massage, a driver or an extra clean: tell us what you need today.",
      href: `${basePath}/services`,
      label: "Order a service",
    },
    departure: {
      title: "Check-out is today",
      text: `Please leave the villa by ${checkOutTime}. We can book a driver to the airport.`,
      href: `${basePath}/services`,
      label: "Book a transfer",
    },
    after: {
      title: "Thank you for staying with us",
      text: "Forgot something at the villa or need a receipt? Write to the concierge.",
      href: `${basePath}/concierge`,
      label: "Write to the concierge",
    },
  }[phase];

  const tiles = [
    { href: "/check-in", icon: KeyRound, title: "Door code", text: "Check-in and arrival" },
    { href: "/wifi", icon: Wifi, title: "Wi-Fi", text: wifiName ?? "Network and password" },
    { href: "/guide", icon: BookOpen, title: "Villa guide", text: "How everything works" },
    { href: "/neighborhood", icon: MapPin, title: "Around the villa", text: "Cafes, beaches, transport" },
    { href: "/house-rules", icon: ScrollText, title: "House rules", text: "Good to know" },
    { href: "/requests", icon: Inbox, title: "Your requests", text: "What you asked us for" },
    ...(hasOrders ? [{ href: "/services/orders", icon: ReceiptText, title: "Your orders", text: "Status and times" }] : []),
    { href: "/offline", icon: Download, title: "Save offline", text: "Print or keep a copy" },
  ];

  return (
    <div className="flex flex-col gap-5">
      <PortalHeading
        photo="villa-pool-2"
        photoUrl={photoUrl}
        title={villaName}
        lead={[guestName ? `Welcome, ${guestName.replace(/\.$/, "")}` : "Welcome", place].filter(Boolean).join(". ")}
      >
        <GlassStat label="Check-in" value={stayDay(checkIn)} sub={`from ${checkInTime}`} />
        <GlassStat label="Check-out" value={stayDay(checkOut)} sub={`by ${checkOutTime}`} />
      </PortalHeading>

      <section className="stay-next">
        <h2>{next.title}</h2>
        <p>{next.text}</p>
        {villaKnownFrom && <p>You have booked a {villaName.toLowerCase()}. We tell you which villa it is here on {stayDay(villaKnownFrom)}.</p>}
        <Link href={next.href} className="btn btn-primary">{next.label}</Link>
      </section>

      {phase !== "after" && (coordinates || driverAddress || phone) && (
        <section className="stay-way" aria-label="Getting to the villa">
          {coordinates && (
            <a href={googleDirectionsUrl(coordinates)} target="_blank" rel="noopener noreferrer" className="btn btn-secondary">
              <Navigation size={18} aria-hidden="true" /> Directions
            </a>
          )}
          {(driverAddress || coordinates) && (
            <DriverCard villaName={villaName} address={driverAddress} coordinates={formatCoordinates(coordinates) || null} phone={phone} />
          )}
          {phone && (
            <a href={`tel:${phone}`} className="btn btn-secondary">
              <Phone size={18} aria-hidden="true" /> Call us
            </a>
          )}
        </section>
      )}

      {children}

      <nav className="stay-tiles" aria-label="Your stay">
        {tiles.map((t) => (
          <Link key={t.href} href={basePath + t.href}>
            <t.icon size={22} strokeWidth={1.7} aria-hidden="true" />
            <b>{t.title}</b>
            <span>{t.text}</span>
          </Link>
        ))}
      </nav>

      <section className="stay-ask">
        <h2>Need anything else?</h2>
        <p>Ask about dinner, transport or the villa itself. The concierge answers in the chat.</p>
        <div>
          <Link href={`${basePath}/concierge`} className="btn btn-secondary">
            <ConciergeBell size={18} aria-hidden="true" /> Ask the concierge
          </Link>
          <Link href={`${basePath}/emergency`} className="btn stay-help">
            <LifeBuoy size={18} aria-hidden="true" /> Emergency contacts
          </Link>
        </div>
      </section>
    </div>
  );
}
