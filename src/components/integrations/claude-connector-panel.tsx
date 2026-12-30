"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { StateDot, WorkCard } from "@/components/dashboard/work-page";
import { Button } from "@/components/ui/button";
import { CopyLine } from "@/components/ui/copy-line";
import { CloseKeyButton } from "@/components/integrations/close-key-button";
import { createApiKey } from "@/lib/development/server/api/api-key-actions";
import { showDate } from "@/lib/display";

/**
 * Connects Claude to this workspace: by signing in (claude.ai, phone), or with
 * a key for programs on a computer. A key is shown once; the server takes the
 * company from the session, never from here.
 */

export interface ConnectorConnectionRow {
  id: string;
  clientName: string;
  userName: string | null;
  createdAt: string;
  lastUsedAt: string | null;
}

export interface ConnectorKeyRow {
  id: string;
  label: string;
  last4: string;
  isActive: boolean;
  createdAt: string;
  lastUsedAt: string | null;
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

  const used = (at: string | null) => (at ? `last used ${showDate(at)}` : "not used yet");

  return (
    <div className="case-cols">
      <main className="case-stack">
        <WorkCard title="Connect in Claude" note="On the web, on a computer or on a phone">
          <ol className="set-steps">
            <li>
              In Claude open <b>Settings</b>, then <b>Connectors</b>, then <b>Add custom connector</b>.
            </li>
            <li>
              Paste this address.
              <CopyLine value={endpointUrl} label="Address for Claude" />
            </li>
            <li>
              Sign in with your Arconique login and press <b>Allow</b>. Then ask: &ldquo;What needs my attention today?&rdquo;
            </li>
          </ol>
        </WorkCard>

        <WorkCard title="Who is connected" count={connections.length || undefined}>
          {connections.length === 0 ? (
            <p className="case-none">Nobody yet. A connection appears here after somebody presses Allow.</p>
          ) : (
            <ul className="stays entries">
              {connections.map((c) => (
                <li key={c.id}>
                  <div className="when">
                    <b>{c.userName ? `${c.userName}, ${c.clientName}` : c.clientName}</b>
                    <small>
                      Since {showDate(c.createdAt)}, {used(c.lastUsedAt)}
                    </small>
                  </div>
                  <CloseKeyButton kind="connection" id={c.id} name={c.clientName} />
                </li>
              ))}
            </ul>
          )}
        </WorkCard>

        <WorkCard title="With a key" note="For Claude Code and other programs on a computer">
          {fullKey ? (
            <>
              <p className="sheet-note">Copy this key now, it is shown only once. Whoever has it can read this workspace.</p>
              <CopyLine value={fullKey} label="New key" />
              <h3 className="set-sub">Claude Code, in the terminal</h3>
              <CopyLine value={claudeCode} label="Command for Claude Code" />
              <h3 className="set-sub">Claude on a computer</h3>
              <p className="case-none">Settings, Developer, Edit config. Paste this and start Claude again. The computer needs Node.js.</p>
              <CopyLine value={desktop} label="Settings for Claude on a computer" block />
            </>
          ) : (
            <>
              <label className="sheet-switch">
                <input type="checkbox" checked={allowDrafts} onChange={(e) => setAllowDrafts(e.target.checked)} />
                <span>
                  <b>May also prepare drafts</b>
                  <small>A repair, a reply or a follow-up. Nothing is created or sent until a person says yes under AI drafts.</small>
                </span>
              </label>
              {error && (
                <p className="sheet-problem" role="alert">
                  {error}
                </p>
              )}
              <div className="set-go">
                <Button type="button" variant="secondary" onClick={create} disabled={pending} data-testid="claude-connector-create">
                  {pending ? "Creating…" : "Create a key"}
                </Button>
              </div>
            </>
          )}
          {keys.length > 0 && (
            <ul className="stays entries">
              {keys.map((k) => (
                <li key={k.id} data-past={k.isActive ? undefined : true}>
                  <div className="when">
                    <b>
                      {k.label}, ends in {k.last4}
                    </b>
                    <small>
                      Since {showDate(k.createdAt)}, {used(k.lastUsedAt)}
                    </small>
                  </div>
                  {k.isActive ? <CloseKeyButton kind="key" id={k.id} name={k.label} /> : <StateDot tone="quiet">Closed</StateDot>}
                </li>
              ))}
            </ul>
          )}
        </WorkCard>
      </main>
      <aside className="case-rail">
        <WorkCard title="What Claude sees">
          <ul className="set-ticks">
            <li>Villas, bookings, arrivals and departures</li>
            <li>Cleaning, repairs and tasks</li>
            <li>Owner statements and payouts</li>
            <li>Units, buyers and investors, if you build</li>
          </ul>
        </WorkCard>
        <WorkCard title="What it cannot do">
          <ul className="set-ticks" data-no>
            <li>Create, change or delete anything</li>
            <li>See another company</li>
            <li>Send a message without your yes</li>
          </ul>
        </WorkCard>
      </aside>
    </div>
  );
}
