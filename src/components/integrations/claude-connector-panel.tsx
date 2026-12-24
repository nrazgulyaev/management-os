"use client";

import { showDate } from "@/lib/display";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Check, Copy, KeyRound } from "lucide-react";
import { Button } from "@/components/ui/button";
import { inputCls } from "@/components/admin/form-shell";
import { createApiKey } from "@/lib/development/server/api/api-key-actions";
import { ApiKeyRevokeButton } from "@/components/development/platform/api-key-row-actions";
import { revokeClaudeConnection } from "@/lib/mcp/connection-actions";

/**
 * Arconique OS connector for Claude — setup panel (Management + Development).
 *
 * Creates an org API key with the single scope `mcp:read` (the server derives
 * org + actor; this component never sends an org id), shows it ONCE, and
 * gives copy-paste setup for Claude Code and Claude Desktop. claude.ai (web +
 * mobile) connects by URL and signs in through OAuth (/auth/claude-connect);
 * those connections are listed here and can be disconnected.
 */

export interface ConnectorConnectionRow {
  id: string;
  clientName: string;
  userName: string | null;
  createdAt: string;
  lastUsedAt: string | null;
}

function DisconnectButton({ grantId }: { grantId: string }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <span className="inline-flex items-center gap-1.5">
      <button
        type="button"
        className="text-[12px] text-danger hover:underline disabled:opacity-50"
        disabled={pending}
        onClick={() => {
          if (!confirming) return setConfirming(true);
          startTransition(async () => {
            const r = await revokeClaudeConnection(grantId);
            if (r.ok) router.refresh();
            else setError(r.error);
          });
        }}
      >
        {pending ? "Disconnecting…" : confirming ? "Confirm disconnect" : "Disconnect"}
      </button>
      {error ? <span className="text-[12px] text-danger">{error}</span> : null}
    </span>
  );
}

export interface ConnectorKeyRow {
  id: string;
  label: string;
  last4: string;
  isActive: boolean;
  createdAt: string;
  lastUsedAt: string | null;
}

function CopyField({ value, multiline = false }: { value: string; multiline?: boolean }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      /* clipboard denied — the field is selectable */
    }
  };
  return (
    <div className="flex items-start gap-2">
      {multiline ? (
        <textarea
          readOnly
          value={value}
          rows={Math.min(12, value.split("\n").length)}
          className={`${inputCls} font-mono text-xs`}
          onFocus={(e) => e.currentTarget.select()}
        />
      ) : (
        <input
          readOnly
          value={value}
          className={`${inputCls} font-mono text-xs`}
          onFocus={(e) => e.currentTarget.select()}
        />
      )}
      <Button type="button" variant="secondary" onClick={copy} aria-label="Copy">
        {copied ? <Check className="w-4 h-4" strokeWidth={1.75} /> : <Copy className="w-4 h-4" strokeWidth={1.75} />}
        {copied ? "Copied" : "Copy"}
      </Button>
    </div>
  );
}

export function ClaudeConnectorPanel({
  endpointUrl,
  keys,
  connections = [],
}: {
  endpointUrl: string;
  keys: ConnectorKeyRow[];
  connections?: ConnectorConnectionRow[];
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [fullKey, setFullKey] = useState<string | null>(null);
  const [allowDrafts, setAllowDrafts] = useState(false);

  const create = () => {
    setError(null);
    startTransition(async () => {
      try {
        const res = await createApiKey({
          keyLabel: "Claude connector",
          keyType: "live",
          scopes: allowDrafts ? ["mcp:read", "mcp:draft"] : ["mcp:read"],
          rateLimitPerMinute: 120,
        });
        if (!res.ok) {
          setError(res.error ?? "Could not create the key");
          return;
        }
        setFullKey(res.fullKey);
        router.refresh();
      } catch (e) {
        setError(e instanceof Error ? e.message : "Could not create the key");
      }
    });
  };

  const keyText = fullKey ?? "<YOUR_KEY>";
  const claudeCode = `claude mcp add --transport http arconique-os ${endpointUrl} --header "Authorization: Bearer ${keyText}"`;
  const desktop = JSON.stringify(
    {
      mcpServers: {
        "arconique-os": {
          command: "npx",
          args: ["-y", "mcp-remote", endpointUrl, "--header", "Authorization:${AUTH_HEADER}"],
          env: { AUTH_HEADER: `Bearer ${keyText}` },
        },
      },
    },
    null,
    2,
  );
  const active = keys.filter((k) => k.isActive);

  return (
    <div className="flex flex-col gap-6">
      <section className="flex flex-col gap-2">
        <div className="label">What it does</div>
        <p className="text-[13px] text-ink-2 max-w-[720px]">
          Lets Claude read this workspace — villas, bookings, arrivals and departures, turnovers,
          maintenance tickets, tasks, owner statements, payouts, and for developers the unit board,
          leads, buyer payment schedules and capital calls. It is <strong>read-only</strong> by default:
          Claude cannot create, change or delete anything, and every request is limited to this organization.
          A key created with &ldquo;Allow drafts&rdquo; can also propose a maintenance ticket, an inbox reply or a lead
          follow-up as a <strong>draft</strong>; nothing is created or sent until a person approves it under AI drafts.
        </p>
      </section>

      <section className="flex flex-col gap-3">
        <div className="label">claude.ai (web, desktop app, mobile)</div>
        <p className="text-[13px] text-ink-2 max-w-[720px]">
          In Claude open Settings → Connectors → Add custom connector, paste this URL, then sign in
          with your Arconique account and press “Allow”. No key needed.
        </p>
        <CopyField value={endpointUrl} />
      </section>

      <section className="flex flex-col gap-2">
        <div className="label">Connected via sign-in ({connections.length})</div>
        {connections.length === 0 ? (
          <p className="text-[13px] text-ink-3">No sign-in connections yet.</p>
        ) : (
          <ul className="flex flex-col divide-y divide-line-soft border border-line-soft rounded-md">
            {connections.map((c) => (
              <li key={c.id} className="flex items-center justify-between gap-3 px-4 py-2.5 text-[13px]">
                <span className="flex flex-col">
                  <span className="text-ink">
                    {c.clientName}
                    {c.userName ? <span className="text-ink-3"> · by {c.userName}</span> : null}
                  </span>
                  <span className="text-[12px] text-ink-3">
                    Connected {showDate(c.createdAt)}
                    {c.lastUsedAt ? ` · last used ${showDate(c.lastUsedAt)}` : " · never used"}
                  </span>
                </span>
                <DisconnectButton grantId={c.id} />
              </li>
            ))}
          </ul>
        )}
      </section>

      <div className="label pt-2 border-t border-line-soft">Claude Code / Claude Desktop config (key-based)</div>

      <section className="flex flex-col gap-3">
        <div className="label">1 · Create a connector key</div>
        {fullKey ? (
          <div className="flex flex-col gap-2">
            <div className="rounded-md border border-warning/30 bg-warning-weak/30 px-4 py-3 text-sm text-ink">
              Copy this key now — it is shown only once. Anyone with it can read this workspace, so
              keep it private and revoke it below if it leaks.
            </div>
            <CopyField value={fullKey} />
          </div>
        ) : (
          <div className="flex items-center gap-3 flex-wrap">
            <label className="flex items-center gap-2 text-[13px] text-ink-2">
              <input type="checkbox" checked={allowDrafts} onChange={(e) => setAllowDrafts(e.target.checked)} />
              Allow drafts (Claude can propose tickets, replies, follow-ups for a person to approve)
            </label>
            <Button type="button" onClick={create} disabled={pending} data-testid="claude-connector-create">
              <KeyRound className="w-4 h-4" strokeWidth={1.75} />
              {pending ? "Creating…" : "Create connector key"}
            </Button>
            {error ? <span className="text-[12px] text-danger">{error}</span> : null}
          </div>
        )}
      </section>

      <section className="flex flex-col gap-3">
        <div className="label">2 · Connect Claude</div>
        <div className="flex flex-col gap-1.5">
          <div className="text-[13px] font-medium text-ink">Claude Code (terminal)</div>
          <CopyField value={claudeCode} />
        </div>
        <div className="flex flex-col gap-1.5">
          <div className="text-[13px] font-medium text-ink">Claude Desktop</div>
          <p className="text-[12px] text-ink-3">
            Settings → Developer → Edit config, paste into <code>claude_desktop_config.json</code>,
            then restart Claude Desktop. Needs Node.js installed.
          </p>
          <CopyField value={desktop} multiline />
        </div>
        <p className="text-[12px] text-ink-3">
          Try asking: “What needs my attention today?” or “Which units are still available?”
        </p>
      </section>

      <section className="flex flex-col gap-2">
        <div className="label">Connector keys ({active.length} active)</div>
        {keys.length === 0 ? (
          <p className="text-[13px] text-ink-3">No connector keys yet.</p>
        ) : (
          <ul className="flex flex-col divide-y divide-line-soft border border-line-soft rounded-md">
            {keys.map((k) => (
              <li key={k.id} className="flex items-center justify-between gap-3 px-4 py-2.5 text-[13px]">
                <span className="flex flex-col">
                  <span className="text-ink">
                    {k.label} <span className="font-mono text-ink-3">…{k.last4}</span>
                  </span>
                  <span className="text-[12px] text-ink-3">
                    Created {showDate(k.createdAt)}
                    {k.lastUsedAt ? ` · last used ${showDate(k.lastUsedAt)}` : " · never used"}
                  </span>
                </span>
                {k.isActive ? <ApiKeyRevokeButton keyId={k.id} /> : <span className="text-ink-3">Revoked</span>}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
