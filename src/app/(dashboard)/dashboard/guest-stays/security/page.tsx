import Link from "next/link";
import { FigureStrip, StateDot, WorkCard, WorkEmpty, WorkLinks } from "@/components/dashboard/work-page";
import { LinksHead } from "@/components/guest-stays/links-head";
import { WEIGHT, details, guestOf, happened } from "@/components/guest-stays/words";
import { QueryWarningCard } from "@/components/system/query-warning-card";
import { listSecurityEvents, type SecurityEventSeverity } from "@/features/guest-stays/security";
import { safeList } from "@/features/system/db-health";
import { isStayLinkKmsConfigured } from "@/lib/env";
import { stayMoment } from "@/lib/stay-dates";

export const metadata = { title: "Safety of guest links" };
export const dynamic = "force-dynamic";

const LIMIT = 200;
const DAY = 86_400_000;
const SHOW: Record<string, { label: string; severity?: SecurityEventSeverity[] }> = {
  "": { label: "Everything" },
  look: { label: "Only warnings", severity: ["medium", "high", "critical"] },
};

export default async function LinkSafetyPage({ searchParams }: { searchParams: Promise<{ show?: string }> }) {
  const asked = (await searchParams).show ?? "";
  const show = asked in SHOW ? asked : "";
  const result = await safeList("guest_stay_security_events.recent", () => listSecurityEvents({ severity: SHOW[show]!.severity, limit: LIMIT }));
  const rows = result.value;
  const today = rows.filter((e) => new Date(e.createdAt).getTime() > Date.now() - DAY);
  const alarms = today.filter((e) => e.severity === "high" || e.severity === "critical").length;
  const seen = (type: string) => today.filter((e) => e.eventType === type).length;
  const locked = isStayLinkKmsConfigured();

  return (
    <div className="work">
      <LinksHead on="/dashboard/guest-stays/security" title="Safety of guest links" lead="Who opened the door code and the Wi-Fi password, who typed wrong codes, and what looked strange." safety />
      <QueryWarningCard result={result} tableName="guest_stay_security_events" />
      {rows.length > 0 && !show && (
        <FigureStrip
          lead={{ label: "Warnings today", value: alarms, sub: alarms ? "open them below" : "nothing strange in the last 24 hours" }}
          rest={[
            { label: "Door code opened", value: seen("lock_code_viewed"), sub: "in the last 24 hours" },
            { label: "Wi-Fi password opened", value: seen("wifi_viewed"), sub: "in the last 24 hours" },
            { label: "Saved passwords", value: locked ? "Encrypted" : "Test key", sub: locked ? "nobody can read them outside" : "set your own key before real guests", tone: locked ? "ok" : "warn" },
          ]}
        />
      )}
      {rows.length === 0 && !show ? (
        <WorkEmpty photo="villa-hillside" title="Nothing has happened yet">
          Codes, wrong tries and every look at the door code or the Wi-Fi password appear here.
        </WorkEmpty>
      ) : (
        <WorkCard
          title="What happened"
          count={rows.length < LIMIT ? rows.length : undefined}
          note={rows.length === LIMIT ? `The last ${LIMIT}` : undefined}
          aside={
            <nav className="work-seg" aria-label="What to show">
              {Object.entries(SHOW).map(([k, v]) => (
                <Link key={k} href={k ? `?show=${k}` : "?"} scroll={false} aria-current={k === show ? "page" : undefined}>
                  {v.label}
                </Link>
              ))}
            </nav>
          }
        >
          {rows.length === 0 ? (
            <p className="case-none">No warnings. All is calm.</p>
          ) : (
            <ul className="stays runs">
              {rows.map((e) => {
                const weight = WEIGHT[e.severity] ?? WEIGHT.low!;
                const more = details(e);
                return (
                  <li key={e.id}>
                    <div className="who">
                      {e.guestStayTokenId ? <Link href={`/dashboard/guest-stays/tokens/${e.guestStayTokenId}`}>{guestOf(e)}</Link> : <b>{e.guestName ?? "No guest"}</b>}
                      <small>{e.villaCode}</small>
                    </div>
                    <div className="said">
                      {happened(e.eventType)}
                      {more && <small>{more}</small>}
                    </div>
                    <StateDot tone={weight.tone}>{weight.label}</StateDot>
                    <span className="at">{stayMoment(e.createdAt)}</span>
                  </li>
                );
              })}
            </ul>
          )}
        </WorkCard>
      )}
      <WorkLinks label="Next to it" links={[{ href: "/dashboard/villa-guides/wifi", label: "Wi-Fi of the villas" }, { href: "/dashboard/concierge", label: "Guest chats" }]} />
    </div>
  );
}
