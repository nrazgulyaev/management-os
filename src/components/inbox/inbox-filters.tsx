"use client";

import { useRouter } from "next/navigation";

type Option = { value: string; label: string };

/** Whose letters, from where and about which villa. A choice works at once. */
export function InboxFilters({ now, channels, villas }: { now: Record<string, string>; channels: Option[]; villas: Option[] }) {
  const router = useRouter();
  const go = (part: Record<string, string>) => {
    const q = new URLSearchParams(Object.entries({ ...now, ...part }).filter(([, v]) => v));
    router.push(`/dashboard/inbox${q.size ? `?${q}` : ""}`);
  };
  const who = now.unread === "1" ? "unread" : (now.assignee ?? "");
  return (
    <div className="talk-filters">
      <select aria-label="Whose" className="later-pick" value={who} onChange={(e) => go(e.target.value === "unread" ? { unread: "1", assignee: "" } : { unread: "", assignee: e.target.value })}>
        <option value="">Anybody</option>
        <option value="me">Mine</option>
        <option value="unassigned">Nobody answers</option>
        <option value="unread">Not read</option>
      </select>
      {channels.length > 1 && (
        <select aria-label="From where" className="later-pick" value={now.channel ?? ""} onChange={(e) => go({ channel: e.target.value })}>
          <option value="">Any place</option>
          {channels.map((c) => (
            <option key={c.value} value={c.value}>
              {c.label}
            </option>
          ))}
        </select>
      )}
      {villas.length > 0 && (
        <select aria-label="Villa" className="later-pick" value={now.villa ?? ""} onChange={(e) => go({ villa: e.target.value })}>
          <option value="">Any villa</option>
          {villas.map((v) => (
            <option key={v.value} value={v.value}>
              {v.label}
            </option>
          ))}
        </select>
      )}
    </div>
  );
}
