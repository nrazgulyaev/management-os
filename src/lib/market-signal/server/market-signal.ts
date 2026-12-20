import "server-only";

import { sql } from "drizzle-orm";
import { getDb, rowsOf } from "@/lib/db/client";
import { BALI_AREAS, mapLocationToArea, type BaliArea } from "../areas-pure";
import { fetchAreaSignals, marketSignalUrl, MARKET_SIGNAL_SOURCE } from "../mcp-client";
import { MAX_RAW_CHARS } from "../mcp-pure";

/**
 * External rental-demand signal per Bali area (Market Map public MCP).
 * GLOBAL data (no tenant column); the project/villa -> area mapping is the
 * org-scoped side. Optional: everything is a no-op / empty when
 * MARKET_MAP_MCP_URL is unset. UNVERIFIED against the live endpoint.
 */

export type SnapshotJobResult = {
  status: "success" | "partial_success" | "failed" | "skipped";
  summary: string;
  areasStored: number;
  metricsStored: number;
  errors: string[];
};

/** Fetch every area and store today's snapshot (idempotent per day). */
export async function runMarketSignalSnapshot(
  opts: { areas?: readonly BaliArea[]; env?: NodeJS.ProcessEnv } = {},
): Promise<SnapshotJobResult> {
  const url = marketSignalUrl(opts.env);
  if (!url) {
    return { status: "skipped", summary: "MARKET_MAP_MCP_URL not set - market signal disabled.", areasStored: 0, metricsStored: 0, errors: [] };
  }
  const db = getDb();
  if (!db) return { status: "failed", summary: "Database is not configured.", areasStored: 0, metricsStored: 0, errors: ["db"] };

  const fetched = await fetchAreaSignals(url, opts.areas ?? BALI_AREAS);
  if (!fetched.ok) {
    return { status: "failed", summary: `No usable data from the market signal source (${fetched.errors.slice(0, 3).join("; ")}).`, areasStored: 0, metricsStored: 0, errors: fetched.errors };
  }
  let metricsStored = 0;
  for (const a of fetched.areas) {
    for (const m of a.metrics) {
      await db.execute(sql`
        insert into market_signal_snapshots (source, area, metric, value, fetched_on)
        values (${MARKET_SIGNAL_SOURCE}, ${a.area}, ${m.metric}, ${m.value}, (now() at time zone 'Asia/Makassar')::date)
        on conflict (source, area, metric, fetched_on) do update set value = excluded.value, fetched_at = now()`);
      metricsStored += 1;
    }
    await db.execute(sql`
      insert into market_signal_snapshots (source, area, metric, raw, fetched_on)
      values (${MARKET_SIGNAL_SOURCE}, ${a.area}, '_raw', ${JSON.stringify({ text: a.raw.slice(0, MAX_RAW_CHARS) })}::jsonb, (now() at time zone 'Asia/Makassar')::date)
      on conflict (source, area, metric, fetched_on) do update set raw = excluded.raw, fetched_at = now()`);
  }
  const partial = fetched.errors.length > 0;
  return {
    status: partial ? "partial_success" : "success",
    summary: `Stored ${metricsStored} metrics for ${fetched.areas.length}/${(opts.areas ?? BALI_AREAS).length} areas${partial ? ` (${fetched.errors.length} failed)` : ""}.`,
    areasStored: fetched.areas.length,
    metricsStored,
    errors: fetched.errors,
  };
}

export type AreaSignal = {
  area: BaliArea;
  fetchedOn: string; // yyyy-mm-dd
  fetchedAt: string; // ISO
  metrics: Array<{ metric: string; value: number }>;
};

/** Latest snapshot for one area; null when none / disabled DB. Never throws. */
export async function getLatestAreaSignal(area: BaliArea): Promise<AreaSignal | null> {
  const db = getDb();
  if (!db) return null;
  try {
    const rows = rowsOf<{ metric: string; value: string | null; fetched_on: string; fetched_at: Date | string }>(
      await db.execute(sql`
        select metric, value, fetched_on::text as fetched_on, fetched_at
        from market_signal_snapshots
        where source = ${MARKET_SIGNAL_SOURCE} and area = ${area} and metric <> '_raw'
          and fetched_on = (select max(fetched_on) from market_signal_snapshots
                            where source = ${MARKET_SIGNAL_SOURCE} and area = ${area} and metric <> '_raw')
        order by metric limit 60`),
    );
    if (rows.length === 0) return null;
    return {
      area,
      fetchedOn: rows[0].fetched_on,
      fetchedAt: new Date(rows[0].fetched_at).toISOString(),
      metrics: rows.filter((r) => r.value !== null).map((r) => ({ metric: r.metric, value: Number(r.value) })),
    };
  } catch {
    return null;
  }
}

/** Distinct areas for this org's projects: [{area, projects:[names]}]. Org-scoped. */
export async function listOrgProjectAreas(organizationId: string): Promise<Array<{ area: BaliArea; projects: string[] }>> {
  const db = getDb();
  if (!db) return [];
  const rows = rowsOf<{ name: string; location: string | null; area: string | null }>(
    await db.execute(sql`
      select name, location, area from projects
      where organization_id = ${organizationId} and status <> 'archived'
      order by name limit 500`),
  );
  const byArea = new Map<BaliArea, string[]>();
  for (const r of rows) {
    const a = mapLocationToArea(r.area, r.location);
    if (!a) continue;
    byArea.set(a, [...(byArea.get(a) ?? []), r.name]);
  }
  return [...byArea.entries()].map(([area, projects]) => ({ area, projects }));
}

/** Area for one villa of this org (via its project); null if not in org / unmapped. */
export async function getVillaArea(organizationId: string, villaId: string): Promise<BaliArea | null> {
  const db = getDb();
  if (!db) return null;
  const rows = rowsOf<{ location: string | null; area: string | null }>(
    await db.execute(sql`
      select p.location, p.area from villas v
      join projects p on p.id = v.project_id
      where v.id = ${villaId} and p.organization_id = ${organizationId} limit 1`),
  );
  if (!rows[0]) return null;
  return mapLocationToArea(rows[0].area, rows[0].location);
}

export { marketSignalUrl };
