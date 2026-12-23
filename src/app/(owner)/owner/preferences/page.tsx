import { getViewerOrgBranding } from "@/lib/branding/branding-queries";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getCurrentOwnerContext } from "@/features/owner-portal/owner-context";
import { getOwnerSettings } from "@/features/owner-portal/get-settings";
import { getOwnerNotificationPrefs } from "@/features/owner-portal/notification-prefs";
import { DEFAULT_NOTIFICATION_PREFS } from "@/features/owner-portal/notification-prefs-types";
import { SectionHeading } from "@/components/dashboard/primitives";
import { SettingsSection } from "@/components/owner-portal/settings-section";
import { SettingsRow } from "@/components/owner-portal/settings-row";
import { OwnerNotificationToggles } from "@/components/owner-portal/owner-notification-toggles";
import { OwnerWeeklyPrefs } from "@/components/owner-portal/owner-weekly-prefs";
import { getOwnerWeeklyPrefs } from "@/features/owner-portal/weekly-prefs";

/**
 * Sprint OWNER-PORTAL · redesign owner-07 — Settings.
 *
 * Visual port of cc-handoff-bundle/cabinets/owner-p1/07-settings.html.
 * Wires the Phase 2.3 owner-07 primitives (SettingsSection / SettingsRow
 * / Toggle) to `getOwnerSettings` (profile / masked payout / 2FA) +
 * `getOwnerNotificationPrefs` (the live toggle state).
 *
 * Interactive: notification toggles persist via
 * updateOwnerNotificationPrefsAction (see OwnerNotificationToggles).
 *
 * Deferred per the prototype spec (flows not built — 2FA-gated):
 * profile inline edit, payout change/reveal, 2FA management. These read
 * as display rows here; the prototype routes each through a dedicated
 * flow (e.g. /owner/settings/payout/edit + owner-2fa).
 */

export const metadata = { title: "Settings" };
export const dynamic = "force-dynamic";

export default async function OwnerSettingsPage() {
  const brandName = (await getViewerOrgBranding()).displayName;
  const owner = await getCurrentOwnerContext();
  if (!owner) redirect("/dashboard");

  const [settings, prefs, weekly] = await Promise.all([
    getOwnerSettings(owner.ownerId),
    getOwnerNotificationPrefs(owner.ownerId).catch(() => DEFAULT_NOTIFICATION_PREFS),
    getOwnerWeeklyPrefs().catch(() => null),
  ]);
  const readOnly = owner.isImpersonating;

  return (
    <div className="flex flex-col gap-6">
      <SectionHeading eyebrow="Your account" title="Settings" />

      {readOnly && (
        <p className="text-xs text-ink-secondary">
          You&rsquo;re viewing as this owner — changes are disabled while
          impersonating.
        </p>
      )}

      <SettingsSection
        title="Profile"
        helper="Your contact info. The Mgmt team uses these for statements, alerts, and review scheduling."
      >
        <SettingsRow
          label="Full name"
          value={settings.profile.name}
          action={<EditAffordance label="Edit" />}
        />
        <SettingsRow
          label="Email"
          value={settings.profile.email}
          action={<EditAffordance label="Edit" />}
        />
        <SettingsRow
          label="Phone"
          value={settings.profile.phone}
          action={<EditAffordance label="Edit" />}
        />
        <SettingsRow
          label="Language"
          value={settings.profile.language}
          action={<EditAffordance label="Edit" />}
        />
      </SettingsSection>

      <SettingsSection
        title="Payout method"
        helper={
          <>
            Where your monthly statement payouts wire.{" "}
            <strong className="text-terra font-medium">Editing requires 2FA</strong>{" "}
            and email confirmation.
            {settings.payout.lastUpdatedLabel
              ? ` Last change: ${settings.payout.lastUpdatedLabel}.`
              : ""}
          </>
        }
      >
        {settings.payout.bankName && settings.payout.bankName !== "—" && (
          <SettingsRow
            label="Method"
            value={settings.payout.bankName}
            action={
              readOnly ? (
                <button
                  className="btn btn-secondary btn-sm opacity-60 cursor-not-allowed"
                  disabled
                  title="Changes are disabled while viewing as this owner"
                >
                  Change method
                </button>
              ) : (
                <Link
                  href="/owner/preferences/payout"
                  className="btn btn-secondary btn-sm"
                >
                  Change method
                </Link>
              )
            }
          />
        )}
        <SettingsRow label="Currency" value={settings.payout.currency} />
        <SettingsRow
          label="Account number"
          value={<span className="mono">{settings.payout.maskedAccount}</span>}
          action={
            readOnly ? (
              <button
                className="btn btn-ghost btn-sm opacity-60 cursor-not-allowed"
                disabled
                title="Changes are disabled while viewing as this owner"
              >
                Edit payout method
              </button>
            ) : (
              <Link href="/owner/preferences/payout" className="btn btn-ghost btn-sm">
                Edit payout method
              </Link>
            )
          }
        />
        <SettingsRow
          label="Wire schedule"
          value="1st of each month, 09:00 GMT+8"
          action={
            <span className="font-mono text-[10.5px] tracking-[0.06em] text-ink-4">
              FIXED
            </span>
          }
        />
      </SettingsSection>

      <SettingsSection
        title="Notifications"
        helper={`When and how ${brandName} reaches out. SMS is for arrival alerts only.`}
      >
        <OwnerNotificationToggles initial={prefs} disabled={readOnly} />
      </SettingsSection>

      {weekly && (
        <SettingsSection title="Weekly summary" helper="Last week's income, occupancy, next arrivals and works, by email and WhatsApp.">
          <OwnerWeeklyPrefs on={weekly.on} language={weekly.language} disabled={readOnly} />
        </SettingsSection>
      )}

      <SettingsSection
        title="Portal access"
        helper="Who can sign into this portal as you. Multi-user access is deferred to 2.5."
      >
        <SettingsRow
          label="Primary"
          value={`${settings.profile.email} · 2FA ${settings.twoFactorEnabled ? "via SMS" : "not enabled"}`}
          action={
            <button
              className="btn btn-secondary btn-sm opacity-60 cursor-not-allowed"
              disabled
              title="2FA management coming soon"
            >
              Manage 2FA
            </button>
          }
        />
        <SettingsRow
          label="Delegates"
          value={
            <span className="italic text-ink-3">
              None · invite delegate available in 2.5
            </span>
          }
        />
        <SettingsRow
          label="Calendar"
          value="Display options for your calendar"
          action={
            <Link href="/owner/preferences/calendar" className="btn btn-ghost btn-sm">
              Open →
            </Link>
          }
        />
      </SettingsSection>

      <SettingsSection
        title={`Leaving ${brandName}`}
        tone="warn"
        helper="Off-boarding is initiated through your MSA termination clause. Speak with the Director first — there's a 90-day grace period and your final statement finalises after that."
      >
        <div className="pt-3">
          <Link href="/owner/inbox" className="btn btn-secondary btn-sm btn-warn-soft">
            Request termination call
          </Link>
        </div>
      </SettingsSection>
    </div>
  );
}

/**
 * Deferred edit affordance — matches the mock's ghost "Edit" button.
 * Inline profile / payout edits route through dedicated 2FA-gated flows
 * that aren't built yet, so the button renders disabled (same pattern as
 * the "Manage 2FA" control above), preserving the visual without
 * fabricating an action.
 */
function EditAffordance({ label }: { label: string }) {
  return (
    <button
      className="btn btn-ghost btn-sm opacity-60 cursor-not-allowed"
      disabled
      title="Editing requires confirmation — coming soon"
    >
      {label}
    </button>
  );
}
