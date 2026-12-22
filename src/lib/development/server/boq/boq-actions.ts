"use server";

import { and, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { requireDb } from "@/lib/db/client";
import {
  boqDocuments,
  boqSections,
  boqItems,
} from "@/lib/db/schema/boq";
import { requireInternalUser } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { recordAuditEvent } from "@/features/audit/services";
import {
  diffBoqRevisions,
  type BoqRevisionDiff,
} from "../cabinets/qs-cabinet-queries";
import { rollupBoqTotals } from "./boq-helpers";
import {
  parseBoqCsv,
  serializeBoqCsv,
  type CsvBoqItem,
  type CsvBoqSection,
} from "./boq-import-export";
import { userFacing } from "@/lib/errors/user-error-pure";

const STATUSES = [
  "draft",
  "under_review",
  "approved",
  "tender",
  "awarded",
  "superseded",
  "archived",
] as const;

const createDocSchema = z.object({
  boqCode: z.string().min(1),
  title: z.string().min(1),
  description: z.string().nullable().optional(),
  projectId: z.string().uuid(),
  villaId: z.string().uuid().nullable().optional(),
  versionLabel: z.string().min(1),
  versionNumber: z.number().int().positive().default(1),
  currency: z.string().default("IDR"),
  qsFirm: z.string().nullable().optional(),
  notes: z.string().nullable().optional(),
});

export async function createBoqDocument(
  input: z.input<typeof createDocSchema>,
) {
  return userFacing(async () => {
  const ctx = await requireInternalUser();
  const organizationId = await requireOrgId();
  const parsed = createDocSchema.parse(input);
  const db = requireDb();
  const [row] = await db
    .insert(boqDocuments)
    .values({
      organizationId,
      boqCode: parsed.boqCode,
      title: parsed.title,
      description: parsed.description ?? null,
      projectId: parsed.projectId,
      villaId: parsed.villaId ?? null,
      versionLabel: parsed.versionLabel,
      versionNumber: parsed.versionNumber,
      currency: parsed.currency,
      qsFirm: parsed.qsFirm ?? null,
      notes: parsed.notes ?? null,
      status: "draft",
      preparedBy: ctx.appUser?.id ?? null,
    })
    .returning();
  return row;
});
}

const addSectionSchema = z.object({
  boqDocumentId: z.string().uuid(),
  parentSectionId: z.string().uuid().nullable().optional(),
  sectionCode: z.string().min(1),
  sectionName: z.string().min(1),
  description: z.string().nullable().optional(),
  displayOrder: z.number().int().default(0),
});

export async function addBoqSection(input: z.input<typeof addSectionSchema>) {
  return userFacing(async () => {
  await requireInternalUser();
  const organizationId = await requireOrgId();
  const parsed = addSectionSchema.parse(input);
  const db = requireDb();
  const [row] = await db
    .insert(boqSections)
    .values({
      organizationId,
      boqDocumentId: parsed.boqDocumentId,
      parentSectionId: parsed.parentSectionId ?? null,
      sectionCode: parsed.sectionCode,
      sectionName: parsed.sectionName,
      description: parsed.description ?? null,
      displayOrder: parsed.displayOrder,
    })
    .returning();
  return row;
});
}

const addItemSchema = z.object({
  sectionId: z.string().uuid(),
  itemCode: z.string().min(1),
  description: z.string().min(1),
  quantity: z.number().positive(),
  unitOfMeasure: z.string().min(1),
  unitRateMinor: z.bigint().nonnegative(),
  rateCurrency: z.string().default("IDR"),
  costCategoryId: z.string().uuid().nullable().optional(),
  specificationId: z.string().uuid().nullable().optional(),
  inventoryItemId: z.string().uuid().nullable().optional(),
  wasteFactor: z.number().nonnegative().optional(),
  logisticsFactor: z.number().nonnegative().optional(),
  laborFactor: z.number().nonnegative().optional(),
  displayOrder: z.number().int().default(0),
  notes: z.string().nullable().optional(),
});

/**
 * Add a single line item, then recompute section subtotals + document
 * total atomically.
 */
export async function addBoqItem(input: z.input<typeof addItemSchema>) {
  return userFacing(async () => {
  await requireInternalUser();
  const organizationId = await requireOrgId();
  const parsed = addItemSchema.parse(input);
  const db = requireDb();

  return db.transaction(async (tx) => {
    const [item] = await tx
      .insert(boqItems)
      .values({
        organizationId,
        sectionId: parsed.sectionId,
        itemCode: parsed.itemCode,
        description: parsed.description,
        quantity: String(parsed.quantity),
        unitOfMeasure: parsed.unitOfMeasure,
        unitRateMinor: parsed.unitRateMinor,
        rateCurrency: parsed.rateCurrency,
        costCategoryId: parsed.costCategoryId ?? null,
        specificationId: parsed.specificationId ?? null,
        inventoryItemId: parsed.inventoryItemId ?? null,
        wasteFactor: parsed.wasteFactor != null ? String(parsed.wasteFactor) : null,
        logisticsFactor:
          parsed.logisticsFactor != null ? String(parsed.logisticsFactor) : null,
        laborFactor: parsed.laborFactor != null ? String(parsed.laborFactor) : null,
        displayOrder: parsed.displayOrder,
        notes: parsed.notes ?? null,
      })
      .returning();

    // Recompute totals for this section's parent document.
    const [section] = await tx
      .select({ docId: boqSections.boqDocumentId })
      .from(boqSections)
      .where(eq(boqSections.id, parsed.sectionId))
      .limit(1);
    if (section) {
      await recomputeBoqTotalsTx(tx, section.docId, organizationId);
    }
    return item;
  });
});
}

/** Recompute section subtotals + document total. Atomic helper. */
async function recomputeBoqTotalsTx(
  tx: Parameters<Parameters<ReturnType<typeof requireDb>["transaction"]>[0]>[0],
  documentId: string,
  organizationId: string,
) {
  const sections = await tx
    .select({
      id: boqSections.id,
      parentSectionId: boqSections.parentSectionId,
    })
    .from(boqSections)
    .where(eq(boqSections.boqDocumentId, documentId));
  const sectionIds = sections.map((s) => s.id);
  const items =
    sectionIds.length === 0
      ? []
      : await tx
          .select({
            sectionId: boqItems.sectionId,
            totalMinor: boqItems.totalMinor,
          })
          .from(boqItems)
          .where(inArray(boqItems.sectionId, sectionIds));

  const result = rollupBoqTotals(
    sections,
    items.map((i) => ({
      sectionId: i.sectionId,
      totalMinor: Number(i.totalMinor ?? 0),
    })),
  );

  for (const [sectionId, subtotal] of result.sectionSubtotals) {
    await tx
      .update(boqSections)
      .set({ subtotalMinor: BigInt(subtotal) })
      .where(
        and(
          eq(boqSections.id, sectionId),
          eq(boqSections.organizationId, organizationId),
        ),
      );
  }
  await tx
    .update(boqDocuments)
    .set({ totalAmountMinor: BigInt(result.documentTotal) })
    .where(
      and(
        eq(boqDocuments.id, documentId),
        eq(boqDocuments.organizationId, organizationId),
      ),
    );
}

/** Manual recompute trigger (also runs after every addBoqItem). */
export async function recomputeBoqTotals(input: { boqDocumentId: string }) {
  return userFacing(async () => {
  await requireInternalUser();
  const organizationId = await requireOrgId();
  const db = requireDb();
  return db.transaction(async (tx) => {
    await recomputeBoqTotalsTx(tx, input.boqDocumentId, organizationId);
  });
});
}

const importCsvSchema = z.object({
  boqDocumentId: z.string().uuid(),
  csv: z.string().min(1),
});

/**
 * Import a CSV into an existing BOQ document. Atomic: clears existing
 * sections + items first, then inserts the new structure, then
 * recomputes totals — all in one transaction.
 */
export async function importBoqFromCsv(
  input: z.input<typeof importCsvSchema>,
) {
  return userFacing(async () => {
  await requireInternalUser();
  const organizationId = await requireOrgId();
  const parsed = importCsvSchema.parse(input);
  const db = requireDb();
  const csvData = parseBoqCsv(parsed.csv);

  return db.transaction(async (tx) => {
    // Clear existing sections (cascades to items via ON DELETE CASCADE).
    await tx
      .delete(boqSections)
      .where(
        and(
          eq(boqSections.boqDocumentId, parsed.boqDocumentId),
          eq(boqSections.organizationId, organizationId),
        ),
      );

    // Insert sections, capturing their IDs by section_code.
    const sectionIdByCode = new Map<string, string>();
    for (const s of csvData.sections) {
      const [row] = await tx
        .insert(boqSections)
        .values({
          organizationId,
          boqDocumentId: parsed.boqDocumentId,
          sectionCode: s.sectionCode,
          sectionName: s.sectionName,
          displayOrder: 0,
        })
        .returning();
      sectionIdByCode.set(s.sectionCode, row.id);
    }

    // Insert items.
    for (const it of csvData.items) {
      const sectionId = sectionIdByCode.get(it.sectionCode);
      if (!sectionId) {
        throw new Error(
          `importBoqFromCsv: item references unknown section_code '${it.sectionCode}'`,
        );
      }
      await tx.insert(boqItems).values({
        organizationId,
        sectionId,
        itemCode: it.itemCode,
        description: it.description,
        quantity: String(it.quantity),
        unitOfMeasure: it.uom,
        unitRateMinor: it.unitRateMinor,
        rateCurrency: it.currency,
      });
    }

    await recomputeBoqTotalsTx(tx, parsed.boqDocumentId, organizationId);
    return {
      sectionCount: csvData.sections.length,
      itemCount: csvData.items.length,
    };
  });
});
}

/** Build a CSV string for download. */
export async function exportBoqAsCsv(input: { boqDocumentId: string }) {
  return userFacing(async () => {
  await requireInternalUser();
  const organizationId = await requireOrgId();
  const db = requireDb();
  const sections = await db
    .select()
    .from(boqSections)
    .where(
      and(
        eq(boqSections.boqDocumentId, input.boqDocumentId),
        eq(boqSections.organizationId, organizationId),
      ),
    );
  const sectionIds = sections.map((s) => s.id);
  const items =
    sectionIds.length === 0
      ? []
      : await db
          .select()
          .from(boqItems)
          .where(
            and(
              inArray(boqItems.sectionId, sectionIds),
              eq(boqItems.organizationId, organizationId),
            ),
          );
  const sectionCodeById = new Map(sections.map((s) => [s.id, s.sectionCode]));
  const csvSections: CsvBoqSection[] = sections.map((s) => ({
    sectionCode: s.sectionCode,
    sectionName: s.sectionName,
  }));
  const csvItems: CsvBoqItem[] = items.map((it) => ({
    sectionCode: sectionCodeById.get(it.sectionId) ?? "",
    itemCode: it.itemCode,
    description: it.description,
    quantity: Number(it.quantity),
    uom: it.unitOfMeasure,
    unitRateMinor: it.unitRateMinor,
    currency: it.rateCurrency,
  }));
  return serializeBoqCsv({ sections: csvSections, items: csvItems });
});
}

const inlineAddSchema = z.object({
  /** Target BOQ document (a "revision" in the QS desk vocabulary). */
  boqDocumentId: z.string().uuid(),
  /** Section resolved case-insensitively by code within the document. */
  sectionCode: z.string().min(1),
  itemCode: z.string().min(1),
  description: z.string().min(1),
  quantity: z.union([z.number(), z.string()]),
  unitOfMeasure: z.string().min(1),
  /** Unit rate in major units (e.g. 12.50); converted to minor here. */
  unitRateMajor: z.union([z.number(), z.string()]),
});

/**
 * QS-desk inline "New estimate line" — adds a single boq_item to the
 * section matching `sectionCode` inside `boqDocumentId`. Wraps the
 * existing atomic `addBoqItem` (which recomputes section + document
 * subtotals) and audit-logs the insert. Section codes are resolved
 * case-insensitively against the document's own sections; unknown codes
 * throw so the operator fixes the code rather than silently mis-filing.
 */
export async function addBoqLineInline(
  input: z.input<typeof inlineAddSchema>,
) {
  return userFacing(async () => {
  const ctx = await requireInternalUser();
  const organizationId = await requireOrgId();
  const parsed = inlineAddSchema.parse(input);
  const db = requireDb();

  const [doc] = await db
    .select()
    .from(boqDocuments)
    .where(
      and(
        eq(boqDocuments.id, parsed.boqDocumentId),
        eq(boqDocuments.organizationId, organizationId),
      ),
    )
    .limit(1);
  if (!doc) throw new Error("boq_document_not_found");

  const sections = await db
    .select({ id: boqSections.id, sectionCode: boqSections.sectionCode })
    .from(boqSections)
    .where(eq(boqSections.boqDocumentId, parsed.boqDocumentId));
  const wanted = parsed.sectionCode.trim().toLowerCase();
  const section = sections.find(
    (s) => s.sectionCode.trim().toLowerCase() === wanted,
  );
  if (!section) {
    throw new Error(`section_not_found: ${parsed.sectionCode}`);
  }

  const qtyNumber = Number(parsed.quantity);
  if (!Number.isFinite(qtyNumber) || qtyNumber <= 0) {
    throw new Error("quantity must be > 0");
  }
  const rateMajor = Number(parsed.unitRateMajor);
  if (!Number.isFinite(rateMajor) || rateMajor < 0) {
    throw new Error("unit_rate must be >= 0");
  }
  // USDT uses 6dp minor units; everything else uses 2dp (cents).
  const minorMultiplier = doc.currency.toUpperCase() === "USDT" ? 1_000_000 : 100;
  const unitRateMinor = BigInt(Math.round(rateMajor * minorMultiplier));

  const item = await addBoqItem({
    sectionId: section.id,
    itemCode: parsed.itemCode.trim(),
    description: parsed.description.trim(),
    quantity: qtyNumber,
    unitOfMeasure: parsed.unitOfMeasure.trim(),
    unitRateMinor,
    rateCurrency: doc.currency,
  });

  await recordAuditEvent({
    action: "boq_item.create",
    entityType: "boq_item",
    entityId: item.id,
    actorUserId: ctx.appUser?.id ?? null,
    after: {
      itemCode: item.itemCode,
      description: item.description,
      quantity: item.quantity,
      unitRateMinor: item.unitRateMinor?.toString() ?? null,
      totalMinor: item.totalMinor?.toString() ?? null,
    },
    metadata: {
      boqDocumentId: parsed.boqDocumentId,
      boqCode: doc.boqCode,
      sectionCode: parsed.sectionCode,
      source: "qs_cabinet_inline_add",
    },
  });

  return item;
});
}

const diffSchema = z.object({
  docAId: z.string().uuid(),
  docBId: z.string().uuid(),
});

/**
 * QS-desk "Compare REV" action — server-action wrapper around the
 * `server-only` `diffBoqRevisions` reader so the client toolbar can
 * invoke it. Internal-only; the underlying reader org-scopes both docs.
 */
export async function compareBoqRevisions(
  input: z.input<typeof diffSchema>,
): Promise<BoqRevisionDiff> {
  return userFacing(async () => {
  await requireInternalUser();
  const parsed = diffSchema.parse(input);
  return diffBoqRevisions(parsed.docAId, parsed.docBId);
});
}

const deleteItemSchema = z.object({
  boqItemId: z.string().uuid(),
});

/**
 * QS-desk inline delete-line. Org-scoped: refuses to touch an item that
 * does not belong to the caller's org. After deletion, recomputes the
 * parent section + document subtotals atomically and audit-logs the
 * removal (before-image captured for reversibility).
 */
export async function deleteBoqLine(input: z.input<typeof deleteItemSchema>) {
  return userFacing(async () => {
  const ctx = await requireInternalUser();
  const organizationId = await requireOrgId();
  const parsed = deleteItemSchema.parse(input);
  const db = requireDb();

  const [item] = await db
    .select()
    .from(boqItems)
    .where(
      and(
        eq(boqItems.id, parsed.boqItemId),
        eq(boqItems.organizationId, organizationId),
      ),
    )
    .limit(1);
  if (!item) throw new Error("boq_item_not_found");

  const [section] = await db
    .select({ docId: boqSections.boqDocumentId })
    .from(boqSections)
    .where(eq(boqSections.id, item.sectionId))
    .limit(1);

  await db.transaction(async (tx) => {
    await tx
      .delete(boqItems)
      .where(
        and(
          eq(boqItems.id, parsed.boqItemId),
          eq(boqItems.organizationId, organizationId),
        ),
      );
    if (section) {
      await recomputeBoqTotalsTx(tx, section.docId, organizationId);
    }
  });

  await recordAuditEvent({
    action: "boq_item.delete",
    entityType: "boq_item",
    entityId: item.id,
    actorUserId: ctx.appUser?.id ?? null,
    before: {
      itemCode: item.itemCode,
      description: item.description,
      quantity: item.quantity,
      unitRateMinor: item.unitRateMinor?.toString() ?? null,
      totalMinor: item.totalMinor?.toString() ?? null,
    },
    metadata: {
      sectionId: item.sectionId,
      source: "qs_cabinet_inline_delete",
    },
  });

  return { deletedId: item.id };
});
}

const editLineSchema = z.object({
  boqItemId: z.string().uuid(),
  itemCode: z.string().min(1),
  description: z.string().min(1),
  quantity: z.union([z.number(), z.string()]),
  unitOfMeasure: z.string().min(1),
  /** Unit rate in MAJOR units (e.g. 12.50); converted to minor here. */
  unitRateMajor: z.union([z.number(), z.string()]),
});

/**
 * QS-desk inline edit-line. Org-scoped: refuses to touch an item that
 * does not belong to the caller's org. Updates the editable estimate
 * fields (code / description / qty / unit / rate); `total_minor` is a
 * GENERATED STORED column so it is never set here — the DB recomputes it
 * from quantity * unit_rate_minor. After the update we recompute the
 * parent section + document subtotals atomically and audit-log the change
 * (before + after images for reversibility).
 */
export async function editBoqLine(input: z.input<typeof editLineSchema>) {
  return userFacing(async () => {
  const ctx = await requireInternalUser();
  const organizationId = await requireOrgId();
  const parsed = editLineSchema.parse(input);
  const db = requireDb();

  const [item] = await db
    .select()
    .from(boqItems)
    .where(
      and(
        eq(boqItems.id, parsed.boqItemId),
        eq(boqItems.organizationId, organizationId),
      ),
    )
    .limit(1);
  if (!item) throw new Error("boq_item_not_found");

  const [section] = await db
    .select({
      docId: boqSections.boqDocumentId,
    })
    .from(boqSections)
    .where(eq(boqSections.id, item.sectionId))
    .limit(1);

  // Resolve the document currency to pick the minor-unit multiplier.
  let currency = item.rateCurrency;
  if (section) {
    const [doc] = await db
      .select({ currency: boqDocuments.currency })
      .from(boqDocuments)
      .where(eq(boqDocuments.id, section.docId))
      .limit(1);
    if (doc) currency = doc.currency;
  }

  const qtyNumber = Number(parsed.quantity);
  if (!Number.isFinite(qtyNumber) || qtyNumber <= 0) {
    throw new Error("quantity must be > 0");
  }
  const rateMajor = Number(parsed.unitRateMajor);
  if (!Number.isFinite(rateMajor) || rateMajor < 0) {
    throw new Error("unit_rate must be >= 0");
  }
  // USDT uses 6dp minor units; everything else uses 2dp (cents).
  const minorMultiplier = currency.toUpperCase() === "USDT" ? 1_000_000 : 100;
  const unitRateMinor = BigInt(Math.round(rateMajor * minorMultiplier));

  const [updated] = await db.transaction(async (tx) => {
    const rows = await tx
      .update(boqItems)
      .set({
        itemCode: parsed.itemCode.trim(),
        description: parsed.description.trim(),
        quantity: String(qtyNumber),
        unitOfMeasure: parsed.unitOfMeasure.trim(),
        unitRateMinor,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(boqItems.id, parsed.boqItemId),
          eq(boqItems.organizationId, organizationId),
        ),
      )
      .returning();
    if (section) {
      await recomputeBoqTotalsTx(tx, section.docId, organizationId);
    }
    return rows;
  });

  await recordAuditEvent({
    action: "boq_item.update",
    entityType: "boq_item",
    entityId: item.id,
    actorUserId: ctx.appUser?.id ?? null,
    before: {
      itemCode: item.itemCode,
      description: item.description,
      quantity: item.quantity,
      unitOfMeasure: item.unitOfMeasure,
      unitRateMinor: item.unitRateMinor?.toString() ?? null,
      totalMinor: item.totalMinor?.toString() ?? null,
    },
    after: {
      itemCode: updated?.itemCode ?? null,
      description: updated?.description ?? null,
      quantity: updated?.quantity ?? null,
      unitOfMeasure: updated?.unitOfMeasure ?? null,
      unitRateMinor: updated?.unitRateMinor?.toString() ?? null,
      totalMinor: updated?.totalMinor?.toString() ?? null,
    },
    metadata: {
      sectionId: item.sectionId,
      source: "boq_detail_inline_edit",
    },
  });

  return updated ?? item;
});
}

const transitionSchema = z.object({
  boqDocumentId: z.string().uuid(),
  to: z.enum(STATUSES),
});

export async function transitionBoqStatus(
  input: z.input<typeof transitionSchema>,
) {
  return userFacing(async () => {
  const ctx = await requireInternalUser();
  const organizationId = await requireOrgId();
  const parsed = transitionSchema.parse(input);
  const db = requireDb();
  const updates: Record<string, unknown> = { status: parsed.to };
  if (parsed.to === "approved") {
    updates.approvedBy = ctx.appUser?.id ?? null;
    updates.approvedAt = new Date();
  }
  const [row] = await db
    .update(boqDocuments)
    .set(updates)
    .where(
      and(
        eq(boqDocuments.id, parsed.boqDocumentId),
        eq(boqDocuments.organizationId, organizationId),
      ),
    )
    .returning();
  return row;
});
}
