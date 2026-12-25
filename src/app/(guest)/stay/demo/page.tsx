import { StayShell } from "@/components/layout/stay-shell";
import { StayHome } from "@/components/stay/stay-home";
import { DEMO_STAY } from "@/features/demo-data/stay-demo-content";

export const metadata = { title: "Your stay" };

export default function StayDemoPage() {
  return (
    <StayShell villaName={DEMO_STAY.villaName} dates="25 Apr → 29 Apr" basePath="/stay/demo">
      <StayHome
        basePath="/stay/demo"
        villaName={DEMO_STAY.villaName}
        place={DEMO_STAY.area}
        guestName={DEMO_STAY.guestSalutation}
        checkIn="2026-04-25"
        checkOut="2026-04-29"
        checkInTime="15:00"
        checkOutTime="11:00"
        today="2026-04-23"
        wifiName={DEMO_STAY.wifi.network}
        hasOrders={false}
        coordinates={DEMO_STAY.coordinates}
        driverAddress={DEMO_STAY.driverAddress}
        phone={DEMO_STAY.phone}
      />
    </StayShell>
  );
}
