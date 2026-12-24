import Link from "next/link";
import { AlertTriangle, OctagonX } from "lucide-react";
import type { DeliveryStatus } from "@/features/channels/delivery-queries";
import { SendingSwitch } from "./_send-controls";

/** Anything stopped or broken, said first on every channel screen. */
export function DeliveryBanner({ status, canWrite }: { status: DeliveryStatus; canWrite: boolean }) {
  if (!status.connected) return null;
  const villas = status.villas.filter((v) => v.state === "stopped").map((v) => v.name);
  const prices = status.villas.flatMap((v) => v.channels.filter((c) => c.pricesStopped).map((c) => `${c.name} · ${v.name}`));
  const some = (list: string[]) => list.slice(0, 5).join(", ") + (list.length > 5 ? ` and ${list.length - 5} more` : "");
  return (
    <>
      {status.companyStopped && (
        <div className="ch-banner is-stop" role="alert">
          <OctagonX aria-hidden className="w-6 h-6 shrink-0" />
          <div>
            <strong>SENDING IS STOPPED for the whole company.</strong>
            <p>No dates and no prices leave Arconique. Platforms keep selling with what they had. Bookings from them still arrive.</p>
          </div>
          {canWrite && <SendingSwitch scope="company" stopped />}
        </div>
      )}
      {(villas.length > 0 || prices.length > 0) && (
        <div className="ch-banner is-stop" role="alert">
          <OctagonX aria-hidden className="w-6 h-6 shrink-0" />
          <div>
            {villas.length > 0 && <p><strong>Sending stopped for:</strong> {some(villas)}</p>}
            {prices.length > 0 && <p><strong>Prices stopped (dates still sent):</strong> {some(prices)}</p>}
            <p><Link href="/dashboard/channels/status" className="underline">Resume on the status page</Link></p>
          </div>
        </div>
      )}
      {!status.working && (
        <div className="ch-banner is-warn" role="alert">
          <AlertTriangle aria-hidden className="w-6 h-6 shrink-0" />
          <div>
            <strong>The connection to the booking platforms does not work.</strong>
            <p>Check the platforms by hand and ask your administrator to open Connection settings.</p>
          </div>
        </div>
      )}
      {status.isTest && (
        <div className="ch-banner is-warn">
          <AlertTriangle aria-hidden className="w-6 h-6 shrink-0" />
          <div><strong>Test mode.</strong> <span>Nothing here reaches real guests.</span></div>
        </div>
      )}
    </>
  );
}
