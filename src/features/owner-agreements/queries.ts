import "server-only";
import { createHash } from "node:crypto";
import { and, desc, eq, ne, sql } from "drizzle-orm";
import { requireDb, rowsOf, type DB } from "@/lib/db/client";
import { documents } from "@/lib/db/schema/documents";
import { orgInvoiceSettings } from "@/lib/db/schema/org-invoice-settings";
import { ownerAgreements, ownerAgreementVillas } from "@/lib/db/schema/owner-agreements";
import { ownerTaxTerms } from "@/lib/db/schema/owner-taxes";
import { owners } from "@/lib/db/schema/ownership";
import { projects, villas } from "@/lib/db/schema/projects";
import { acOfVillas } from "@/features/villas/ac";
import { baliDate } from "@/lib/stay-dates";
import { agreementState, canonical, type AgreementState, type AgreementTerms, type OwnerPath } from "./pure";

export type AgreementRow = typeof ownerAgreements.$inferSelect;
type Executor = Pick<DB, "select">;

export const hashTerms = (t: AgreementTerms) => createHash("sha256").update(canonical(t)).digest("hex");

/** The terms as they would be sent right now. */
export async function currentTerms(db: Executor & Parameters<typeof acOfVillas>[0], a: AgreementRow): Promise<AgreementTerms> {
  const [[company], [owner], homes, [file]] = await Promise.all([
    db.select().from(orgInvoiceSettings).where(eq(orgInvoiceSettings.organizationId, a.organizationId)).limit(1),
    db.select({ name: owners.displayName, legal: owners.legalName, holding: ownerTaxTerms.holding, company: ownerTaxTerms.companyName }).from(owners).leftJoin(ownerTaxTerms, eq(ownerTaxTerms.ownerId, owners.id)).where(eq(owners.id, a.ownerId)).limit(1),
    db
      .select({ id: villas.id, code: villas.unitCode, name: villas.name, complex: projects.name, bedrooms: villas.bedrooms, area: villas.builtAreaSqm })
      .from(ownerAgreementVillas)
      .innerJoin(villas, eq(villas.id, ownerAgreementVillas.villaId))
      .innerJoin(projects, eq(projects.id, villas.projectId))
      .where(eq(ownerAgreementVillas.agreementId, a.id))
      .orderBy(villas.unitCode),
    a.documentId ? db.select({ name: documents.fileName, title: documents.title }).from(documents).where(eq(documents.id, a.documentId)).limit(1) : Promise.resolve([]),
  ]);
  const ac = await acOfVillas(db, homes.map((v) => v.id));
  return {
    number: a.number, startsOn: a.startsOn, endsOn: a.endsOn, noticeDays: a.noticeDays, feePct: Math.round(Number(a.feePct) * 10000) / 100, freeNights: a.freeNights, included: a.included, special: a.special,
    company: {
      legalName: company?.legalName ?? null, registrationNumber: company?.registrationNumber ?? null, taxId: company?.taxId ?? null, address: company?.address ?? null,
      signatoryName: company?.signatoryName ?? null, signatoryTitle: company?.signatoryTitle ?? null,
    },
    owner: { name: owner?.legal || owner?.name || "", company: owner?.holding && owner.holding !== "personal" ? owner.company : null },
    villas: homes.map((v) => ({
      id: v.id, code: v.code, name: v.name, complex: v.complex, bedrooms: v.bedrooms, areaSqm: v.area === null ? null : Number(v.area),
      ac: (ac.get(v.id) ?? []).sort((x, y) => x.kind.localeCompare(y.kind)),
    })),
    file: a.documentSha256 ? { name: file?.name ?? file?.title ?? "Agreement", sha256: a.documentSha256 } : null,
  };
}

export interface AgreementView {
  row: AgreementRow;
  state: AgreementState;
  terms: AgreementTerms;
  ownerName: string;
}

const view = async (db: DB, row: AgreementRow, ownerName: string): Promise<AgreementView> => ({
  row, ownerName, state: agreementState(row, baliDate()), terms: row.terms ?? (await currentTerms(db, row)),
});

export async function getAgreement(organizationId: string, id: string): Promise<AgreementView | null> {
  const db = requireDb();
  const [r] = await db
    .select({ a: ownerAgreements, name: owners.displayName })
    .from(ownerAgreements)
    .innerJoin(owners, eq(owners.id, ownerAgreements.ownerId))
    .where(and(eq(ownerAgreements.id, id), eq(ownerAgreements.organizationId, organizationId)))
    .limit(1);
  return r ? view(db, r.a, r.name) : null;
}

/** What the owner may see: nothing that is still a draft. `ownerId` comes from the owner's own session. */
export async function agreementsForOwner(ownerId: string, id?: string): Promise<AgreementView[]> {
  const db = requireDb();
  const rows = await db
    .select({ a: ownerAgreements, name: owners.displayName })
    .from(ownerAgreements)
    .innerJoin(owners, eq(owners.id, ownerAgreements.ownerId))
    .where(and(eq(ownerAgreements.ownerId, ownerId), ne(ownerAgreements.status, "draft"), id ? eq(ownerAgreements.id, id) : undefined))
    .orderBy(desc(ownerAgreements.startsOn));
  return Promise.all(rows.map((r) => view(db, r.a, r.name)));
}

export interface OwnerOnPath extends OwnerPath {
  id: string;
  name: string;
  email: string | null;
  homes: { id: string; code: string; name: string | null; areaSqm: number | null; ac: number }[];
  agreements: { id: string; number: string; state: AgreementState; startsOn: string; endsOn: string | null; feePct: number }[];
}

const ORDER: AgreementState[] = ["active", "upcoming", "sent", "draft", "ended"];

/** Every owner with their villas, agreements and access. */
export async function ownersOnPath(organizationId: string, ownerId?: string): Promise<OwnerOnPath[]> {
  const db = requireDb();
  const [people, held, signed, access] = await Promise.all([
    db
      .select({ id: owners.id, name: owners.displayName, email: owners.email })
      .from(owners)
      .where(and(eq(owners.organizationId, organizationId), sql`${owners.status} <> 'archived'`, ownerId ? eq(owners.id, ownerId) : undefined))
      .orderBy(owners.displayName),
    db.execute(sql`
      select distinct os.owner_id::text as owner_id, v.id::text as id, v.unit_code as code, v.name, v.built_area_sqm::float8 as area,
             coalesce((select sum(units) from villa_ac_units u where u.villa_id = v.id), 0)::int as ac
        from ownership_shares os
        join villas v on v.id = os.villa_id
        join projects p on p.id = v.project_id
       where os.status = 'active' and p.organization_id = ${organizationId}::uuid
       order by v.unit_code`),
    db.select().from(ownerAgreements).where(eq(ownerAgreements.organizationId, organizationId)).orderBy(desc(ownerAgreements.startsOn), desc(ownerAgreements.createdAt)),
    db.execute(sql`
      select o.id::text as owner_id,
             exists (select 1 from app_users_owners g where g.owner_id = o.id and g.status = 'active' and g.grant_type = 'owner_portal') as open,
             exists (select 1 from team_invitations t where t.owner_id = o.id and t.organization_id = ${organizationId}::uuid and t.status = 'pending' and t.expires_at > now()) as invited
        from owners o where o.organization_id = ${organizationId}::uuid`),
  ]);
  const homes = rowsOf<{ owner_id: string; id: string; code: string; name: string | null; area: number | null; ac: number }>(held);
  const doors = new Map(rowsOf<{ owner_id: string; open: boolean; invited: boolean }>(access).map((r) => [r.owner_id, r]));
  const today = baliDate();
  return people.map((o) => {
    const mine = homes.filter((v) => v.owner_id === o.id);
    const list = signed
      .filter((a) => a.ownerId === o.id)
      .map((a) => ({ id: a.id, number: a.number, state: agreementState(a, today), startsOn: a.startsOn, endsOn: a.endsOn, feePct: Math.round(Number(a.feePct) * 10000) / 100 }))
      .sort((x, y) => ORDER.indexOf(x.state) - ORDER.indexOf(y.state));
    const door = doors.get(o.id);
    return {
      ...o,
      homes: mine.map((v) => ({ id: v.id, code: v.code, name: v.name, areaSqm: v.area, ac: v.ac })),
      agreements: list,
      villas: mine.length,
      incomplete: mine.filter((v) => !v.area || !v.ac).map((v) => v.code),
      agreement: list[0]?.state ?? null,
      access: door?.open ? "open" : door?.invited ? "invited" : null,
    };
  });
}
