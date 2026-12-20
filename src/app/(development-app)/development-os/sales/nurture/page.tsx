import type { Metadata } from "next";
import Link from "next/link";
import { HandoffBadge } from "@/components/dashboard/primitives";
import { DevelopmentShell } from "@/components/development/development-shell";
import { NewSequenceForm, SlaSettingsForm } from "@/components/development/sales/nurture-client";
import { requireOrgId } from "@/features/auth/require-org";
import { safeQuery } from "@/lib/development/safe-query";
import { listBoardProjects } from "@/lib/development/server/sales/unit-board";
import { getChannelStatus, getSpeedToLead, listSequences } from "@/lib/development/server/sales/nurture";
import { DEFAULT_SLA, describeMinutes } from "@/lib/development/sales/nurture-pure";
import { formatDate } from "@/lib/utils";

/**
 * Follow-ups (Dev OS sales): speed-to-lead SLA for new leads + automatic
 * WhatsApp / email follow-up sequences that stop on reply or unsubscribe.
 */
export const metadata: Metadata = { title: "Follow-ups · Development OS" };
export const dynamic = "force-dynamic";

export default async function NurturePage() {
  const orgId = await requireOrgId();
  const [stl, sequences, projects, channels] = await Promise.all([
    safeQuery("nurture.stl", getSpeedToLead(orgId), {
      settings: DEFAULT_SLA, windowDays: 30, leads: 0, responded: 0, withinTarget: 0, medianMinutes: null, waiting: [],
    }),
    safeQuery("nurture.sequences", listSequences(orgId), []),
    safeQuery("nurture.projects", listBoardProjects(orgId), []),
    safeQuery("nurture.channels", getChannelStatus(orgId), { whatsapp: "not_connected" as const, email: "test_mode" as const }),
  ]);
  const pctWithin = stl.responded ? Math.round((stl.withinTarget / stl.responded) * 100) : null;
  const breached = stl.waiting.filter((w) => w.breached).length;

  return (
    <DevelopmentShell>
      <div className="page-header">
        <div className="left">
          <div className="crumb">
            <Link href="/development-os">Development OS</Link> / <Link href="/development-os/sales">Sales</Link> /{" "}
            <span>Follow-ups</span>
          </div>
          <h1>Follow-ups</h1>
          <p className="text-[13px] text-ink-3 mt-2 max-w-[720px]">
            How fast your team answers new leads, and automatic WhatsApp and email follow-ups for leads who go quiet.
            Follow-ups stop by themselves when the buyer replies, unsubscribes or reserves.
          </p>
        </div>
      </div>

      <section className="flex flex-col gap-3 mb-8">
        <span className="label">Speed to lead · last {stl.windowDays} days</span>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <div className="card px-4 py-3">
            <div className="label">Median first reply</div>
            <div className="font-mono text-[20px] text-ink mt-1">{stl.medianMinutes === null ? "—" : describeMinutes(stl.medianMinutes)}</div>
          </div>
          <div className="card px-4 py-3">
            <div className="label">Within {stl.settings.targetMinutes} min</div>
            <div className="font-mono text-[20px] text-ink mt-1">{pctWithin === null ? "—" : `${pctWithin}%`}</div>
          </div>
          <div className="card px-4 py-3">
            <div className="label">Waiting for a reply</div>
            <div className="font-mono text-[20px] text-ink mt-1">{stl.waiting.length}</div>
          </div>
          <div className="card px-4 py-3">
            <div className="label">Over target now</div>
            <div className={`font-mono text-[20px] mt-1 ${breached ? "text-danger" : "text-ink"}`}>{breached}</div>
          </div>
        </div>
        {stl.waiting.length ? (
          <div className="card overflow-hidden">
            <div className="overflow-x-auto">
              <table className="data">
                <thead>
                  <tr>
                    <th>Lead</th>
                    <th>Came in</th>
                    <th>Waiting</th>
                  </tr>
                </thead>
                <tbody>
                  {stl.waiting.slice(0, 15).map((w) => (
                    <tr key={w.roleId}>
                      <td className="row-title">
                        <Link href={`/development-os/sales/${w.roleId}`} className="hover:underline underline-offset-2">{w.name}</Link>
                        <span className="block text-[11px] text-ink-3 font-normal">{w.projectName ?? "—"}</span>
                      </td>
                      <td className="text-[12px] text-ink-3 whitespace-nowrap">{formatDate(w.startedAt, "short")}</td>
                      <td>
                        <HandoffBadge tone={w.breached ? "danger" : "warn"}>{describeMinutes(w.waitedMinutes)}</HandoffBadge>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ) : null}
        <div className="card px-5 py-4">
          <SlaSettingsForm settings={stl.settings} />
        </div>
      </section>

      <section className="flex flex-col gap-3">
        <span className="label">Follow-up sequences</span>
        <div className="flex flex-wrap gap-2 text-[12px]">
          <HandoffBadge tone={channels.whatsapp === "connected" ? "ok" : "warn"}>
            WhatsApp: {channels.whatsapp === "connected" ? "connected" : channels.whatsapp === "test_mode" ? "test mode — not delivered" : "not connected — steps won't send"}
          </HandoffBadge>
          <HandoffBadge tone={channels.email === "live" ? "ok" : "warn"}>
            Email: {channels.email === "live" ? "sending" : "test mode — not delivered"}
          </HandoffBadge>
          {channels.whatsapp !== "connected" ? (
            <Link href="/development-os/whatsapp" className="text-ink underline underline-offset-2">Connect WhatsApp →</Link>
          ) : null}
        </div>
        <p className="text-[11px] text-ink-3 max-w-[720px]">
          Messages go out only between 09:00 and 19:00 Bali time. New sequences start switched off.
        </p>
        <div className="card px-5 py-4">
          <NewSequenceForm projects={projects.map((p) => ({ id: p.id, name: p.name }))} />
        </div>
        {sequences.length ? (
          <div className="card overflow-hidden">
            <div className="overflow-x-auto">
              <table className="data">
                <thead>
                  <tr>
                    <th>Sequence</th>
                    <th>Status</th>
                    <th className="num">Steps</th>
                    <th className="num">Running</th>
                    <th className="num">Replied</th>
                    <th className="num">Sent</th>
                  </tr>
                </thead>
                <tbody>
                  {sequences.map((s) => (
                    <tr key={s.id}>
                      <td className="row-title">
                        <Link href={`/development-os/sales/nurture/${s.id}`} className="hover:underline underline-offset-2">{s.name}</Link>
                        <span className="block text-[11px] text-ink-3 font-normal">
                          {s.projectName ?? "All projects"}
                          {s.autoEnrollNewLeads ? " · new leads added automatically" : ""}
                        </span>
                      </td>
                      <td>
                        <HandoffBadge tone={s.isActive ? "ok" : "soft"}>{s.isActive ? "On" : "Off"}</HandoffBadge>
                      </td>
                      <td className="num">{s.steps}</td>
                      <td className="num">{s.active}</td>
                      <td className="num">{s.replied}</td>
                      <td className="num">{s.sent}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ) : null}
      </section>
    </DevelopmentShell>
  );
}
