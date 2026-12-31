import Link from "next/link";
import { getCurrentUserContext } from "@/features/auth/permissions";
import { SETTINGS_HREF } from "./_format";

export async function ChannelSectionNav({ current }: { current: "channels" | "types" | "status" | "manager" }) {
  const { roles } = await getCurrentUserContext();
  const tabs = [
    { id: "channels", href: "/dashboard/channels", label: "Channels" },
    { id: "types", href: "/dashboard/channels/types", label: "Villa types" },
    { id: "status", href: "/dashboard/channels/status", label: "Status" },
    { id: "manager", href: "/dashboard/channels/manager", label: "Calendar & conflicts" },
    { id: "feeds", href: "/dashboard/integrations/calendar-feeds", label: "Calendar links" },
    ...(roles.some((r) => r === "super_admin" || r === "director") ? [{ id: "settings", href: SETTINGS_HREF, label: "Connection settings" }] : []),
  ];
  return (
    <nav className="ch-tabs" aria-label="Channel pages">
      {tabs.map((t) => (
        <Link key={t.id} href={t.href} aria-current={t.id === current ? "page" : undefined}>
          {t.label}
        </Link>
      ))}
    </nav>
  );
}
