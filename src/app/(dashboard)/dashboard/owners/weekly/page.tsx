import Link from "next/link";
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

const STATUS: Record<string, string> = { sent: "✓ Sent", failed: "✕ Not sent", off: "– Off", pending: "… Sending" };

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

  return (
    <div className="flex flex-col gap-6 min-w-0">
      <div className="page-header">
        <div className="left">
          <div className="crumb">
            <Link href="/dashboard/owners">Owners &amp; investors</Link> / <span>Weekly summary</span>
          </div>
          <h1>Weekly summary for owners</h1>
          <p className="text-[13px] text-ink-3 mt-2 max-w-[680px]">
            Last week&apos;s income, occupancy, next arrivals and works. No guest names or contacts.
          </p>
        </div>
        <div className="actions">
          {canSwitch && <ToolSwitch tool="ownerWeekly" on={tools.ownerWeekly} label={tools.ownerWeekly ? "Switch off weekly summaries" : "Switch on weekly summaries"} />}
        </div>
      </div>

      <p className="text-[13px]" role="status">
        {tools.ownerWeekly
          ? "✓ Switched on: summaries go out on Monday morning, Bali time."
          : "– Switched off: nothing is sent. You can still preview below."}
      </p>
      <p className="text-[13px] text-ink-3 max-w-[680px]">
        Email goes out only if email sending is set up. WhatsApp stays off until WhatsApp is connected and an approved message template is added for each language; ask support to add it.
      </p>

      <section className="card p-4 flex flex-col gap-3 min-w-0">
        <h2 className="font-medium">Owners</h2>
        {!owners ? (
          <p role="alert" className="text-danger text-[13px]">Owners could not be loaded. Reload the page.</p>
        ) : owners.length === 0 ? (
          <p className="text-[13px] text-ink-3">
            No owner holds a villa yet. <Link className="underline" href="/dashboard/owners">Add an owner and their villa</Link>.
          </p>
        ) : (
          <ul className="flex flex-col divide-y divide-line-soft">
            {owners.map((o) => (
              <li key={o.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <div className="min-w-0">
                  <div className="text-sm break-words">{o.name}</div>
                  <div className="text-[12px] text-ink-3">
                    {o.wanted ? "✓ On" : "– Off"} · {LANGUAGE_NAMES[languageOf(o.language)]}
                    {!o.email && " · no email"}
                    {!o.phone && " · no phone"}
                  </div>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Link className="btn btn-ghost btn-sm min-h-11" href={`?owner=${o.id}`} aria-current={o.id === selected?.id ? "true" : undefined}>
                    Preview
                  </Link>
                  {canEdit && <WeeklyOwnerSwitch ownerId={o.id} on={o.wanted} />}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {selected && (
        <section className="card p-4 flex flex-col gap-3 min-w-0">
          <h2 className="font-medium break-words">Preview for {selected.name}</h2>
          <nav className="flex flex-wrap gap-2" aria-label="Preview language">
            {LANGUAGES.map((l) => (
              <Link key={l} href={`?owner=${selected.id}&lang=${l}`} className={`btn btn-sm min-h-11 ${l === lang ? "btn-secondary" : "btn-ghost"}`} aria-current={l === lang ? "true" : undefined}>
                {LANGUAGE_NAMES[l]}
              </Link>
            ))}
          </nav>
          {preview ? (
            <>
              <div className="text-sm font-medium">{preview.subject}</div>
              <pre className="whitespace-pre-wrap break-words font-sans text-[13px] text-ink-2">{preview.text}</pre>
            </>
          ) : (
            <p role="alert" className="text-danger text-[13px]">The figures could not be computed. Reload the page.</p>
          )}
        </section>
      )}

      <section className="card p-4 flex flex-col gap-3 min-w-0">
        <h2 className="font-medium">Last sends</h2>
        {!sends ? (
          <p role="alert" className="text-danger text-[13px]">Sends could not be loaded. Reload the page.</p>
        ) : sends.length === 0 ? (
          <p className="text-[13px] text-ink-3">Nothing has been sent yet. The first summaries go out on the Monday after you switch them on.</p>
        ) : (
          <ul className="flex flex-col divide-y divide-line-soft">
            {sends.map((s) => (
              <li key={s.id} className="flex flex-col gap-1 py-2 text-[13px]">
                <div className="break-words">
                  <span className="font-medium">{s.owner}</span> · week of {formatDay(s.weekStart, "en")}
                </div>
                <div>
                  Email: {STATUS[s.email]} · WhatsApp: {STATUS[s.whatsapp]}
                </div>
                {s.reasons && <div className="text-ink-3 break-words">{s.reasons}</div>}
                {canEdit && tools.ownerWeekly && (s.email === "failed" || s.whatsapp === "failed") && (
                  <div className="flex flex-wrap gap-2">
                    {s.email === "failed" && <WeeklyRetry summaryId={s.id} channel="email" />}
                    {s.whatsapp === "failed" && <WeeklyRetry summaryId={s.id} channel="whatsapp" />}
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
