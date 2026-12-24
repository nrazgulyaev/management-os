/**
 * W7 — platform view: orgs at/over a plan limit and the would-block events
 * recorded in observe mode. Cross-tenant; reached only through the
 * (platform-app) super-admin layout, re-checked here.
 */

import { showMoment } from "@/lib/display";
import type { Metadata } from "next";
import Link from "next/link";
import { SectionHeading, Card } from "@/components/dashboard/primitives";
import { Badge } from "@/components/ui/badge";
import { Table, THead, TBody, TR, TH, TD } from "@/components/ui/table";
import { requirePlatformViewer } from "@/features/auth/require-super-admin";
import { safeQuery } from "@/lib/development/safe-query";
import { getEntitlementsMode } from "@/lib/billing/entitlements";
import {
  listEntitlementEvents,
  listOrgLimitStatus,
  type EntitlementEventRow,
  type OrgLimitStatus,
} from "@/lib/billing/entitlements-admin";
import { LIMIT_LABELS, type EnforcedLimitCode } from "@/lib/billing/entitlements-pure";

export const metadata: Metadata = { title: "Plan limits · Platform Admin OS" };
export const dynamic = "force-dynamic";

const TONE = { ok: "neutral", warn: "warning", full: "danger", over: "danger" } as const;

export default async function PlatformEntitlementsPage() {
  await requirePlatformViewer();
  const mode = getEntitlementsMode();
  const [orgs, events] = await Promise.all([
    safeQuery("platform-entitlements.orgs", listOrgLimitStatus(), [] as OrgLimitStatus[], 6000),
    safeQuery("platform-entitlements.events", listEntitlementEvents(30), [] as EntitlementEventRow[], 6000),
  ]);
  const flagged = orgs
    .filter((o) => !o.exempt && (o.worst === "full" || o.worst === "over"))
    .sort((a, b) => a.name.localeCompare(b.name));

  return (
    <div className="max-w-[1400px] mx-auto px-6 md:px-8 py-10 flex flex-col gap-10">
      <div>
        <div className="crumb">
          <Link href="/platform">Platform Admin OS</Link> /{" "}
          <Link href="/platform/billing">Billing</Link> / <span>Plan limits</span>
        </div>
        <SectionHeading
          eyebrow="Platform · billing"
          title="Plan limits"
          subtitle={`Entitlements mode: ${mode.toUpperCase()}. ${
            mode === "enforce"
              ? "Customers are refused when a create would exceed their plan."
              : mode === "observe"
                ? "Nothing is blocked. Would-block hits are recorded here (one row per org, limit and day)."
                : "Limits are switched off."
          } Comp / internal plans and platform admins are always exempt; lookup errors never block.`}
        />
      </div>

      <Card padding="none" overflowHidden>
        <div className="pf-card-h">
          <h3>At or over a limit now · {flagged.length}</h3>
        </div>
        <Table>
          <THead>
            <TR>
              <TH>Org</TH>
              <TH>Plan</TH>
              {(Object.keys(LIMIT_LABELS) as EnforcedLimitCode[]).map((c) => (
                <TH key={c}>{LIMIT_LABELS[c].noun}</TH>
              ))}
            </TR>
          </THead>
          <TBody>
            {flagged.length === 0 ? (
              <TR>
                <TD colSpan={5} className="text-ink-tertiary text-center py-10">
                  No organization is at or over a plan limit.
                </TD>
              </TR>
            ) : (
              flagged.map((o) => (
                <TR key={o.organizationId}>
                  <TD>
                    <Link href={`/platform/billing/${o.organizationCode}`} className="hover:text-accent">
                      {o.name}
                    </Link>
                  </TD>
                  <TD>{o.planName}</TD>
                  {o.limits.map((l) => (
                    <TD key={l.code}>
                      <Badge tone={TONE[l.level]}>
                        {l.current.toString()} / {l.limit === null ? "∞" : l.limit.toString()}
                      </Badge>
                    </TD>
                  ))}
                </TR>
              ))
            )}
          </TBody>
        </Table>
      </Card>

      <Card padding="none" overflowHidden>
        <div className="pf-card-h">
          <h3>Would-block / blocked events · last 30 days · {events.length}</h3>
        </div>
        <Table>
          <THead>
            <TR>
              <TH>Org</TH>
              <TH>Limit</TH>
              <TH>Usage</TH>
              <TH>Outcome</TH>
              <TH>Hits</TH>
              <TH>Last</TH>
            </TR>
          </THead>
          <TBody>
            {events.length === 0 ? (
              <TR>
                <TD colSpan={6} className="text-ink-tertiary text-center py-10">
                  No events recorded.
                </TD>
              </TR>
            ) : (
              events.map((e) => (
                <TR key={`${e.organizationId}-${e.limitCode}-${e.decision}-${e.lastAt.toISOString()}`}>
                  <TD>{e.name}</TD>
                  <TD>{LIMIT_LABELS[e.limitCode as EnforcedLimitCode]?.noun ?? e.limitCode}</TD>
                  <TD className="font-mono tabular-nums">
                    {e.currentValue.toString()} / {e.limitValue === null ? "∞" : e.limitValue.toString()}
                  </TD>
                  <TD>
                    <Badge tone={e.decision === "block" ? "danger" : "warning"}>
                      {e.decision === "block" ? "Blocked" : "Would block"}
                    </Badge>
                  </TD>
                  <TD className="tabular-nums">{e.hits}</TD>
                  <TD className="text-sm">{showMoment(e.lastAt)}</TD>
                </TR>
              ))
            )}
          </TBody>
        </Table>
      </Card>
    </div>
  );
}
