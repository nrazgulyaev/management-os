import { DbStatusNotice } from "@/components/admin/db-status";
import { StateDot, WorkCard } from "@/components/dashboard/work-page";
import { NoteHead } from "@/components/notifications/note-head";
import { PreferenceForm } from "@/components/notifications/preference-form";
import { SelfPreferenceForm } from "@/components/notifications/self-preference-form";
import { CHANNEL, about } from "@/components/notifications/words";
import { getCurrentUserContext, hasPermission } from "@/features/auth/permissions";
import { listAppUsers } from "@/features/auth/users-service";
import { listNotificationPreferences } from "@/features/notifications/services";
import { listOwners } from "@/features/owners/services";
import { MGMT_STAFF_ROLES } from "@/features/team/product-staff-roles";
import { roleName } from "@/features/team/role-name";
import { safeQuery } from "@/lib/development/safe-query";

export const metadata = { title: "What to send" };
export const dynamic = "force-dynamic";

const time = (t: string | null) => t?.slice(0, 5) ?? "";

export default async function NotificationPreferencesPage() {
  const canManage = hasPermission(await getCurrentUserContext(), "notifications.manage");
  const [rules, users, owners] = await Promise.all([
    canManage ? listNotificationPreferences() : [],
    canManage ? safeQuery("notifications.users", listAppUsers(), []) : [],
    canManage ? safeQuery("notifications.owners", listOwners(), []) : [],
  ]);
  const lists = {
    users: users.map((u) => ({ id: u.id, label: u.fullName })),
    owners: owners.map((o) => ({ id: o.id, label: o.displayName })),
    roles: MGMT_STAFF_ROLES.flatMap((r) => (r.internalRole ? [{ id: r.internalRole, label: r.label }] : [])),
  };

  return (
    <div className="work">
      <NoteHead on="/dashboard/notifications/preferences" title="What to send" lead="Choose what the system writes to you, where, and when it must not disturb you." />
      <DbStatusNotice />
      <WorkCard title="For you">
        <SelfPreferenceForm />
      </WorkCard>
      {canManage && (
        <WorkCard title="Rules for the others" count={rules.length || undefined} aside={<PreferenceForm label="New rule" className="btn" {...lists} />}>
          {rules.length === 0 ? (
            <p className="case-none">No rules yet. Messages here in the system always come. Email and the rest come only when a rule allows them.</p>
          ) : (
            <ul className="stays launch">
              {rules.map((r) => {
                const owner = owners.find((o) => o.id === r.ownerId);
                return (
                  <li key={r.id}>
                    <div className="who">
                      <b>{r.appUserName ?? (r.ownerId ? (owner?.displayName ?? "An owner") : r.roleKey ? roleName(r.roleKey) : "Everyone")}</b>
                      <small>{CHANNEL[r.channel] ?? r.channel}</small>
                    </div>
                    <div className="said">
                      {about(r.templateKey)}
                      {(r.quietHoursStart || r.quietHoursEnd) && <small>{`Quiet from ${time(r.quietHoursStart) || "evening"} until ${time(r.quietHoursEnd) || "morning"}`}</small>}
                    </div>
                    <StateDot tone={r.enabled ? "ok" : "quiet"}>{r.enabled ? "Sent" : "Not sent"}</StateDot>
                    <div className="acts">
                      <PreferenceForm
                        label="Change"
                        className="btn btn-sm btn-ghost"
                        {...lists}
                        initial={{
                          id: r.id,
                          who: r.appUserId ? "user" : r.ownerId ? "owner" : r.roleKey ? "role" : "global",
                          appUserId: r.appUserId ?? "",
                          ownerId: r.ownerId ?? "",
                          roleKey: r.roleKey ?? "",
                          channel: r.channel,
                          templateKey: r.templateKey,
                          enabled: r.enabled ? "true" : "false",
                          quietHoursStart: time(r.quietHoursStart),
                          quietHoursEnd: time(r.quietHoursEnd),
                        }}
                      />
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </WorkCard>
      )}
    </div>
  );
}
