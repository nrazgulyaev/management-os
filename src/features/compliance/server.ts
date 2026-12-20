import "server-only";

import { sql } from "drizzle-orm";
import { getDb, rowsOf } from "@/lib/db/client";
import { queueNotification } from "@/features/notifications/services";
import {
  alertText,
  baliToday,
  currentThreshold,
  toEntries,
  type ComplianceCategory,
  type ComplianceStatus,
  type RadarEntry,
  type RadarItem,
} from "@/lib/compliance/compliance-pure";

/** Every query below filters by organization (directly or through projects). */

type Row = Record<string, string | number | null>;
const s = (v: unknown) => (v == null ? null : String(v));

/** Items kept in the compliance register (own table). */
async function registerItems(orgId: string): Promise<RadarItem[]> {
  const db = getDb();
  if (!db) return [];
  const rows = rowsOf<Row>(
    await db.execute(sql`
      SELECT c.id, c.villa_id, COALESCE(v.name, v.unit_code) AS villa_name, c.category, c.title,
             c.reference_number, c.expires_on::text AS expires_on, c.status, c.renewal_lead_days,
             c.responsible_user_id, st.full_name AS staff_name, c.issuer, c.issued_on::text AS issued_on,
             c.staff_id, c.document_url, c.notes
        FROM compliance_items c
        LEFT JOIN villas v ON v.id = c.villa_id
        LEFT JOIN staff st ON st.id = c.staff_id AND st.organization_id = ${orgId}
       WHERE c.organization_id = ${orgId}`),
  );
  return rows.map((r) => ({
    key: `register:${r.id}`,
    source: "register" as const,
    registerId: String(r.id),
    villaId: s(r.villa_id),
    villaName: s(r.villa_name),
    category: String(r.category) as ComplianceCategory,
    title: String(r.title),
    reference: s(r.reference_number),
    expiry: s(r.expires_on),
    status: String(r.status) as ComplianceStatus,
    leadDays: Number(r.renewal_lead_days),
    responsibleUserId: s(r.responsible_user_id),
    href: r.document_url ? String(r.document_url) : null,
    extra: { issuer: s(r.issuer), issuedOn: s(r.issued_on), staffId: s(r.staff_id), documentUrl: s(r.document_url), notes: s(r.notes), staffName: s(r.staff_name) },
  }));
}

/** Read-only sources that already carry a date: do not duplicate, just read. */
async function existingSources(orgId: string): Promise<RadarItem[]> {
  const db = getDb();
  if (!db) return [];
  const mk = (
    source: RadarItem["source"],
    category: ComplianceCategory,
    r: Row,
    title: string,
    href: string | null,
    reference: string | null = null,
  ): RadarItem => ({
    key: `${source}:${r.id}`,
    source,
    registerId: null,
    villaId: s(r.villa_id),
    villaName: s(r.villa_name),
    category,
    title,
    reference,
    expiry: s(r.expiry),
    status: "active",
    leadDays: 60,
    responsibleUserId: null,
    href,
  });

  const [docs, permits, leases, shares, staffRows] = await Promise.all([
    // Documents with an expiry on a villa or project of this org.
    db.execute(sql`
      SELECT d.id, d.title, d.document_type, d.expires_at AT TIME ZONE 'Asia/Makassar' AS exp_local,
             to_char(d.expires_at AT TIME ZONE 'Asia/Makassar', 'YYYY-MM-DD') AS expiry,
             v.id AS villa_id, COALESCE(v.name, v.unit_code) AS villa_name, p.name AS project_name
        FROM documents d
        LEFT JOIN villas v ON d.entity_type = 'villa' AND v.id = d.entity_id
        LEFT JOIN projects p ON p.id = CASE WHEN d.entity_type = 'villa' THEN v.project_id
                                            WHEN d.entity_type = 'project' THEN d.entity_id END
       WHERE d.expires_at IS NOT NULL AND d.status = 'active'
         AND d.entity_type IN ('villa', 'project')
         AND p.organization_id = ${orgId}`),
    db.execute(sql`
      SELECT pp.id, pp.permit_label, pp.permit_number, pp.expires_at::text AS expiry, pr.name AS project_name
        FROM project_permits pp JOIN projects pr ON pr.id = pp.project_id AND pr.organization_id = ${orgId}
       WHERE pp.organization_id = ${orgId} AND pp.expires_at IS NOT NULL
         AND pp.status IN ('approved', 'renewed', 'expired')`),
    db.execute(sql`
      SELECT pr.id, pr.slug, pr.name, pr.leasehold_until::text AS expiry
        FROM projects pr
       WHERE pr.organization_id = ${orgId} AND pr.leasehold_until IS NOT NULL AND pr.status <> 'archived'`),
    db.execute(sql`
      SELECT s.id, s.ends_on::text AS expiry, o.display_name, v.id AS villa_id,
             COALESCE(v.name, v.unit_code) AS villa_name, pr.name AS project_name
        FROM ownership_shares s
        JOIN owners o ON o.id = s.owner_id
        LEFT JOIN villas v ON v.id = s.villa_id
        LEFT JOIN projects pv ON pv.id = v.project_id
        LEFT JOIN projects pp ON pp.id = s.project_id
        LEFT JOIN projects pr ON pr.id = COALESCE(pv.id, pp.id)
       WHERE s.status = 'active' AND s.ends_on IS NOT NULL
         AND COALESCE(pv.organization_id, pp.organization_id, s.organization_id) = ${orgId}`),
    db.execute(sql`
      SELECT st.id, st.full_name, st.role_label, st.ended_on::text AS expiry,
             v.id AS villa_id, COALESCE(v.name, v.unit_code) AS villa_name
        FROM staff st
        LEFT JOIN villas v ON v.id = st.villa_id
        LEFT JOIN projects pv ON pv.id = v.project_id
       WHERE st.organization_id = ${orgId} AND st.active = true AND st.ended_on IS NOT NULL
         AND (v.id IS NULL OR pv.organization_id = ${orgId})`),
  ]);

  const out: RadarItem[] = [];
  for (const r of rowsOf<Row>(docs)) {
    const cat: ComplianceCategory = r.document_type === "contract" ? "contract" : r.document_type === "certificate" ? "licence" : "other";
    out.push(mk("document", cat, r, String(r.title), `/dashboard/documents?doc=${r.id}`));
  }
  for (const r of rowsOf<Row>(permits)) {
    out.push({ ...mk("permit", "permit", r, `${r.permit_label} (${r.project_name})`, null, s(r.permit_number)), villaName: s(r.project_name) });
  }
  for (const r of rowsOf<Row>(leases)) {
    out.push({ ...mk("lease", "lease", r, `Leasehold: ${r.name}`, `/dashboard/projects/${r.slug}`), villaName: String(r.name) });
  }
  for (const r of rowsOf<Row>(shares)) {
    out.push(mk("ownership", "contract", r, `Owner share ends: ${r.display_name}`, `/dashboard/shares`));
  }
  for (const r of rowsOf<Row>(staffRows)) {
    out.push(mk("staff", "contract", r, `Staff contract end: ${r.full_name} (${r.role_label})`, `/dashboard/payroll`));
  }
  return out;
}

export async function listRadarEntries(orgId: string, now: Date = new Date()): Promise<RadarEntry[]> {
  const [reg, ext] = await Promise.all([registerItems(orgId), existingSources(orgId)]);
  return toEntries([...reg, ...ext], baliToday(now));
}

export interface RegisterRow {
  id: string;
  villaId: string | null;
  staffId: string | null;
  category: ComplianceCategory;
  title: string;
  referenceNumber: string | null;
  issuer: string | null;
  issuedOn: string | null;
  expiresOn: string | null;
  renewalLeadDays: number;
  responsibleUserId: string | null;
  documentUrl: string | null;
  notes: string | null;
  status: ComplianceStatus;
}

export async function getRegisterItem(orgId: string, id: string): Promise<RegisterRow | null> {
  const db = getDb();
  if (!db) return null;
  const r = rowsOf<Row>(
    await db.execute(sql`
      SELECT id, villa_id, staff_id, category, title, reference_number, issuer, issued_on::text AS issued_on,
             expires_on::text AS expires_on, renewal_lead_days, responsible_user_id, document_url, notes, status
        FROM compliance_items WHERE id = ${id} AND organization_id = ${orgId}`),
  )[0];
  if (!r) return null;
  return {
    id: String(r.id), villaId: s(r.villa_id), staffId: s(r.staff_id), category: String(r.category) as ComplianceCategory,
    title: String(r.title), referenceNumber: s(r.reference_number), issuer: s(r.issuer), issuedOn: s(r.issued_on),
    expiresOn: s(r.expires_on), renewalLeadDays: Number(r.renewal_lead_days), responsibleUserId: s(r.responsible_user_id),
    documentUrl: s(r.document_url), notes: s(r.notes), status: String(r.status) as ComplianceStatus,
  };
}

export interface PickerOptions {
  villas: { id: string; label: string }[];
  staff: { id: string; label: string }[];
  users: { id: string; label: string }[];
}
export async function listPickerOptions(orgId: string): Promise<PickerOptions> {
  const db = getDb();
  if (!db) return { villas: [], staff: [], users: [] };
  const [v, st, u] = await Promise.all([
    db.execute(sql`SELECT v.id, COALESCE(v.name, v.unit_code) AS label FROM villas v JOIN projects p ON p.id = v.project_id
                    WHERE p.organization_id = ${orgId} AND v.status <> 'archived' ORDER BY 2 LIMIT 500`),
    db.execute(sql`SELECT id, full_name AS label FROM staff WHERE organization_id = ${orgId} AND active = true ORDER BY 2 LIMIT 500`),
    db.execute(sql`SELECT id, full_name AS label FROM app_users WHERE organization_id = ${orgId} AND status = 'active' ORDER BY 2 LIMIT 500`),
  ]);
  const m = (x: unknown) => rowsOf<{ id: string; label: string }>(x);
  return { villas: m(v), staff: m(st), users: m(u) };
}

export interface AlertRunMetrics { items: number; queued: number; alreadySent: number }

/**
 * Daily alert pass for ONE org. One notification per item per threshold
 * crossing: the compliance_alert_log unique key (org, item, threshold, expiry
 * date) is claimed first, so re-running (or a renewed item with a new expiry
 * date) never double-sends. Recipient: the responsible user, else org
 * directors + operations managers.
 */
export async function runComplianceAlertsForOrg(orgId: string, now: Date = new Date()): Promise<AlertRunMetrics> {
  const m: AlertRunMetrics = { items: 0, queued: 0, alreadySent: 0 };
  const db = getDb();
  if (!db) return m;
  const entries = await listRadarEntries(orgId, now);
  for (const e of entries) {
    const t = currentThreshold(e.days, e.leadDays);
    if (t === null || !e.expiry) continue;
    m.items++;
    const claimed = rowsOf<{ id: string }>(
      await db.execute(sql`
        INSERT INTO compliance_alert_log (organization_id, source_key, threshold_days, expires_on)
        VALUES (${orgId}, ${e.key}, ${t}, ${e.expiry})
        ON CONFLICT DO NOTHING RETURNING id`),
    );
    if (!claimed[0]) { m.alreadySent++; continue; }
    const text = alertText(e);
    const common = {
      organizationId: orgId,
      channel: "in_app" as const,
      templateKey: "compliance_expiry",
      title: text.title,
      body: text.body,
      priority: (t <= 7 ? "high" : "normal") as "high" | "normal",
    };
    const dedupe = `compliance:${e.key}:${t}:${e.expiry}`;
    const payloadBase = { href: "/dashboard/compliance", itemKey: e.key, threshold: t };
    // The responsible user must belong to this org (could have been moved/removed).
    let responsible: string | null = null;
    if (e.responsibleUserId) {
      const ok = rowsOf<{ id: string }>(
        await db.execute(sql`SELECT id FROM app_users WHERE id = ${e.responsibleUserId} AND organization_id = ${orgId} AND status = 'active'`),
      )[0];
      responsible = ok?.id ?? null;
    }
    if (responsible) {
      await queueNotification({ ...common, recipientType: "internal_user", recipientId: responsible, payload: payloadBase, dedupeKey: dedupe });
    } else {
      for (const role of ["director", "operations_manager"]) {
        await queueNotification({
          ...common, recipientType: "role", payload: { ...payloadBase, recipientRole: role }, dedupeKey: `${dedupe}:${role}`,
        });
      }
    }
    m.queued++;
  }
  return m;
}
