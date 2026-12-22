"use server";

import { and, eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireDb } from "@/lib/db/client";
import { boqDocuments, boqItems, boqSections } from "@/lib/db/schema/boq";
import { boqActuals } from "@/lib/db/schema/boq-actuals";
import { purchaseOrders } from "@/lib/db/schema/inventory";
import {
  getCurrentUserContext,
  hasPermission,
  AuthorizationError,
} from "@/features/auth/permissions";
import { assertWritableContext } from "@/features/impersonation/resolve-pure";
import { requireOrgId } from "@/features/auth/require-org";
import { recordAuditEvent } from "@/features/audit/services";
import { validateBoqActual } from "@/features/boq/actual-input";
import { run as runVarianceDetector } from "@/features/ai-agents/boq/variance-detector";
import { userFacing } from "@/lib/errors/user-error-pure";

/**
 * BOQ actuals — the write side of the estimate-vs-actual workbench.
 *
 * Until now `boq_actuals` had readers (line detail, QS cabinet, variance
 * detector) but no writer, so every line sat at its planned baseline. These
 * actions let the project team post what was actually delivered / installed
 * against a line, optionally tied to the purchase order it came from, and
 * remove a mistaken entry.
 *
 * Gate: anyone who runs projects, finance or procurement for the org.
 * Every row is org-scoped through the parent line; the PO (if given) must be
 * the same org and the same project as the line.
 */

const WRITE_PERMISSIONS = ["projects.write", "finance.write", "procurement.write"];

async function requireBoqActualWriter() {
  const ctx = await getCurrentUserContext();
  if (ctx.mode === "demo") return ctx;
  if (!ctx.isInternal) throw new AuthorizationError("Internal access required");
  if (ctx.impersonation) assertWritableContext(ctx);
  if (!WRITE_PERMISSIONS.some((p) => hasPermission(ctx, p))) {
    throw new AuthorizationError("Missing permission to record BOQ actuals");
  }
  return ctx;
}

type ActionResult = { ok: true; id: string } | { ok: false; error: string };

const recordSchema = z.object({
  lineId: z.string().uuid(),
  qty: z.union([z.number(), z.string()]),
  rate: z.union([z.number(), z.string()]),
  recordedOn: z.string().nullable().optional(),
  sourcePoId: z.string().uuid().nullable().optional(),
  note: z.string().nullable().optional(),
});

export async function recordBoqActualAction(
  input: z.input<typeof recordSchema>,
): Promise<ActionResult> {
  return userFacing(async () => {
  const ctx = await requireBoqActualWriter();
  const organizationId = await requireOrgId();
  const parsed = recordSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Invalid input." };

  const check = validateBoqActual(parsed.data);
  if (!check.ok) return { ok: false, error: check.error };
  const v = check.value;

  const db = requireDb();
  const [line] = await db
    .select({
      id: boqItems.id,
      itemCode: boqItems.itemCode,
      projectId: boqDocuments.projectId,
    })
    .from(boqItems)
    .innerJoin(boqSections, eq(boqSections.id, boqItems.sectionId))
    .innerJoin(boqDocuments, eq(boqDocuments.id, boqSections.boqDocumentId))
    .where(
      and(
        eq(boqItems.id, parsed.data.lineId),
        eq(boqItems.organizationId, organizationId),
        eq(boqDocuments.organizationId, organizationId),
      ),
    )
    .limit(1);
  if (!line) return { ok: false, error: "BOQ line not found." };

  let sourcePoId: string | null = null;
  if (parsed.data.sourcePoId) {
    const [po] = await db
      .select({ id: purchaseOrders.id })
      .from(purchaseOrders)
      .where(
        and(
          eq(purchaseOrders.id, parsed.data.sourcePoId),
          eq(purchaseOrders.organizationId, organizationId),
          eq(purchaseOrders.projectId, line.projectId),
        ),
      )
      .limit(1);
    if (!po) return { ok: false, error: "Purchase order not found for this project." };
    sourcePoId = po.id;
  }

  const actorUserId = ctx.appUser?.id ?? null;
  const id = await db.transaction(async (tx) => {
    const [row] = await tx
      .insert(boqActuals)
      .values({
        organizationId,
        lineId: line.id,
        qtyActual: String(v.qty),
        rateActual: v.rate.toFixed(2),
        sourcePoId,
        // Noon UTC so the stored day doesn't drift across time zones.
        ...(v.recordedOn ? { recordedAt: new Date(`${v.recordedOn}T12:00:00Z`) } : {}),
        recordedByUserId: actorUserId,
        note: v.note,
      })
      .returning({ id: boqActuals.id });
    await recordAuditEvent(
      {
        action: "boq_actual.record",
        entityType: "boq_actual",
        entityId: row.id,
        actorUserId,
        after: {
          lineId: line.id,
          itemCode: line.itemCode,
          qty: v.qty,
          rate: v.rate,
          sourcePoId,
          recordedOn: v.recordedOn,
          note: v.note,
        },
      },
      { tx },
    );
    return row.id;
  });

  // The variance detector was built but never invoked. Run it for this
  // project right after an actual lands so >5% drifts reach the QS review
  // queue. Deduped (skips lines with an open review); best-effort — a
  // detector failure must never fail the recorded actual.
  try {
    await runVarianceDetector({ organizationId, projectId: line.projectId });
  } catch (err) {
    console.warn("[boq-actual] variance detector failed", err);
  }

  revalidatePath("/development-os/projects", "layout");
  return { ok: true, id };
});
}

const deleteSchema = z.object({ actualId: z.string().uuid() });

export async function deleteBoqActualAction(
  input: z.input<typeof deleteSchema>,
): Promise<ActionResult> {
  return userFacing(async () => {
  const ctx = await requireBoqActualWriter();
  const organizationId = await requireOrgId();
  const parsed = deleteSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Invalid input." };

  const db = requireDb();
  const deleted = await db.transaction(async (tx) => {
    const [row] = await tx
      .delete(boqActuals)
      .where(
        and(
          eq(boqActuals.id, parsed.data.actualId),
          eq(boqActuals.organizationId, organizationId),
        ),
      )
      .returning();
    if (!row) return null;
    await recordAuditEvent(
      {
        action: "boq_actual.delete",
        entityType: "boq_actual",
        entityId: row.id,
        actorUserId: ctx.appUser?.id ?? null,
        before: {
          lineId: row.lineId,
          qty: row.qtyActual,
          rate: row.rateActual,
          sourcePoId: row.sourcePoId,
          recordedAt: row.recordedAt?.toISOString?.() ?? String(row.recordedAt),
          note: row.note,
        },
      },
      { tx },
    );
    return row.id;
  });
  if (!deleted) return { ok: false, error: "Entry not found." };

  revalidatePath("/development-os/projects", "layout");
  return { ok: true, id: deleted };
});
}
