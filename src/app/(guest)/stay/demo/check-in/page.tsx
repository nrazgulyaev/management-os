import Link from "next/link";
import { StayShell } from "@/components/layout/stay-shell";
import { OnlineCheckIn } from "@/components/stay/online-check-in";
import { DEMO_STAY } from "@/features/demo-data/stay-demo-content";

export const metadata = { title: "Check-in · demo" };

export default function StayDemoCheckInPage() {
  return (
    <StayShell
      villaName={DEMO_STAY.villaName}
      dates="25 Apr → 29 Apr"
      basePath="/stay/demo"
    >
      <OnlineCheckIn
        token={null}
        backHref="/stay/demo"
        villaName={DEMO_STAY.villaName}
        photoUrl={null}
        checkIn="2026-04-25"
        checkOut="2026-04-29"
        today="2026-04-25"
        readyFrom="15:00"
        adults={2}
        guests={DEMO_STAY.guests}
        docs={[]}
        scannedAtDesk={false}
        uploads
        arrival={null}
        sent={false}
        here={false}
        keyState={{ open: true }}
        phone={DEMO_STAY.phone}
        doorCode={<div className="ci-code">{DEMO_STAY.demoLockCode}</div>}
      >
        <section className="ci-card ci-how">
          <h2>How to get in</h2>
          <ol>
            <li>Drive through the main gate. There is no front desk to stop at.</li>
            <li>Enter your code on the keypad and press # to confirm.</li>
            <li>Your bedroom is the first on the right, with the sea view.</li>
            <li>
              The Wi-Fi password is on the bedside card and on the <Link href="/stay/demo/wifi">Wi-Fi page</Link>.
            </li>
          </ol>
        </section>
        <section className="ci-card ci-how">
          <h2>Show this to your driver</h2>
          <p lang="id">{DEMO_STAY.driverPhrase.id}</p>
          <p>{DEMO_STAY.driverPhrase.en}</p>
        </section>
      </OnlineCheckIn>
    </StayShell>
  );
}
