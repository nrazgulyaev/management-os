import Link from "next/link";
import { StateDot, WorkCard, WorkEmpty, WorkHead, type Tone } from "@/components/dashboard/work-page";
import { ToolSwitch } from "@/components/calendar/tool-switch";
import { CabinetGate } from "@/components/keystone/cabinet-gate";
import { WeeklyOwnerSwitch, WeeklyRetry } from "@/components/owner-weekly/weekly-controls";
import { canManageEntity, requirePermission } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { baliDate } from "@/features/availability/villa-availability";
import { requireCabinetAccess } from "@/features/keystone/access";
import { weeklyContent } from "@/features/owner-weekly/figures";
import { listWeeklySends, weeklyRecipients } from "@/features/owner-weekly/send";
import { LANGUAGES, LANGUAGE_NAMES, formatDay, languageOf, lastWeekStart, renderWeekly } from "@/features/owner-weekly/weekly-pure";
import { getWorkTools } from "@/features/workspace/tools";
import { getOrgBranding } from "@/lib/branding/branding-queries";
import { safeQuery } from "@/lib/development/safe-query";

export const metadata = { title: "Weekly summary for owners" };
export const dynamic = "force-dynamic";

const STATUS: Record<string, { label: string; tone: Tone }> = {
  sent: { label: "sent", tone: "ok" },
  failed: { label: "not sent", tone: "danger" },
  off: { label: "off", tone: "quiet" },
  pending: { label: "sending", tone: "warn" },
};

export default async function OwnerWeeklyPage({ searchParams }: { searchParams: Promise<{ owner?: string; lang?: string }> }) {
  const { allowed } = await requireCabinetAccess("owners");
  const reads = await requirePermission("owners.read").then(() => true, () => false);
  if (!allowed || !reads) return <CabinetGate cabinet="Owners" />;
  const organizationId = await requireOrgId();
  const [tools, canSwitch, canEdit] = await Promise.all([getWorkTools(organizationId), canManageEntity("channel"), canManageEntity("owner")]);
  const [owners, sends] = await Promise.all([
    safeQuery("weekly.recipients", weeklyRecipients(organizationId), null),
    safeQuery("weekly.sends", listWeeklySends(organizationId), null),
  ]);
  const query = await searchParams;
  const selected = owners?.find((o) => o.id === query.owner) ?? owners?.[0];
  const lang = languageOf(query.lang ?? selected?.language);
  const content = selected ? await safeQuery("weekly.preview", weeklyContent(organizationId, selected.id, lastWeekStart(baliDate())), null, 15_000) : null;
  const preview = content && selected ? renderWeekly(content, lang, selected.name, (await getOrgBranding(organizationId)).displayName) : null;

  const wanted = owners?.filter((o) => o.wanted).length ?? 0;
  const bad = (text: string) => (
    <p role="alert" className="case-none" data-tone="danger">
      {text}
    </p>
  );

  return (
    <div className="work">
      <WorkHead
        crumb={{ href: "/dashboard/owners", label: "Owners" }}
        title="Weekly letter to owners"
        lead={
          <span role="status">
            {tools.ownerWeekly
              ? `Switched on. Goes out on Monday morning, Bali time, to ${wanted} ${wanted === 1 ? "owner" : "owners"}.`
              : "Switched off, nothing is sent. Look at the letter first, then switch it on."}
          </span>
        }
        actions={canSwitch && <ToolSwitch main={!tools.ownerWeekly} tool="ownerWeekly" on={tools.ownerWeekly} label={tools.ownerWeekly ? "Switch off weekly letters" : "Switch on weekly letters"} />}
      />

      {!owners ? (
        bad("Owners could not be loaded. Reload the page.")
      ) : owners.length === 0 || !selected ? (
        <WorkEmpty photo="villa-courtyard" title="No owner holds a villa yet" actions={<Link className="btn btn-primary" href="/dashboard/owners">Add an owner and their villa</Link>}>
          Every Monday each owner gets a short letter: income, occupancy, next arrivals and works. No guest names or contacts.
        </WorkEmpty>
      ) : (
        <div className="letter-cols">
          <WorkCard title="Who gets it" count={owners.length}>
            <ul className="letter-to">
              {owners.map((o) => (
                <li key={o.id} data-on={o.id === selected.id || undefined}>
                  <div>
                    <Link href={`?owner=${o.id}`} scroll={false} aria-current={o.id === selected.id ? "true" : undefined}>
                      {o.name}
                    </Link>
                    <small>
                      {[LANGUAGE_NAMES[languageOf(o.language)], !o.email && "no email", !o.phone && "no phone"].filter(Boolean).join(", ")}
                    </small>
                  </div>
                  <StateDot tone={o.wanted ? "ok" : "quiet"}>{o.wanted ? "On" : "Off"}</StateDot>
                  {canEdit && <WeeklyOwnerSwitch ownerId={o.id} on={o.wanted} />}
                </li>
              ))}
            </ul>
            <p className="case-none">
              Email goes out once email sending is set up. WhatsApp stays off until it is connected and a message template is approved for each language; ask support to add it.
            </p>
          </WorkCard>

          <section className="letter" aria-label={`Letter to ${selected.name}`}>
            <nav className="work-seg" aria-label="Letter language">
              {LANGUAGES.map((l) => (
                <Link key={l} href={`?owner=${selected.id}&lang=${l}`} scroll={false} aria-current={l === lang ? "true" : undefined}>
                  {LANGUAGE_NAMES[l]}
                </Link>
              ))}
            </nav>
            {preview ? (
              <article lang={lang}>
                <h2>{preview.subject}</h2>
                {preview.text.split(/\n{2,}/).map((part, i) => (
                  <p key={i}>{part}</p>
                ))}
              </article>
            ) : (
              bad("The figures could not be computed. Reload the page.")
            )}
          </section>
        </div>
      )}

      {(!sends || sends.length > 0) && (
        <WorkCard title="Sent letters" count={sends?.length}>
          {!sends ? (
            bad("Sent letters could not be loaded. Reload the page.")
          ) : (
            <ul className="stays suppliers">
              {sends.map((s) => (
                <li key={s.id}>
                  <div className="who">
                    <b>{s.owner}</b>
                    <small>Week of {formatDay(s.weekStart, "en")}</small>
                  </div>
                  <div className="reach">
                    <StateDot tone={STATUS[s.email].tone}>Email {STATUS[s.email].label}</StateDot>
                    <StateDot tone={STATUS[s.whatsapp].tone}>WhatsApp {STATUS[s.whatsapp].label}</StateDot>
                    {s.reasons && <span>{s.reasons}</span>}
                  </div>
                  {canEdit && tools.ownerWeekly && (s.email === "failed" || s.whatsapp === "failed") && (
                    <div className="retry">
                      {s.email === "failed" && <WeeklyRetry summaryId={s.id} channel="email" />}
                      {s.whatsapp === "failed" && <WeeklyRetry summaryId={s.id} channel="whatsapp" />}
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </WorkCard>
      )}
    </div>
  );
}
