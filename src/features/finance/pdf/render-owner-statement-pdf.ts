import "server-only";

import * as React from "react";
import { renderToBuffer, type DocumentProps } from "@react-pdf/renderer";
import { OwnerStatementPdf } from "./owner-statement-pdf";
import {
  getOwnerStatementById,
  listStatementLines,
} from "@/features/finance/services";
import { salariesAsOneLine } from "@/features/finance/salary-line-pure";
import { statementPdfFilename } from "@/features/finance/explanation";
import { requireOrgId } from "@/features/auth/require-org";
import { getOrgBranding } from "@/lib/branding/branding-queries";
import { getStatementExplanationSnapshot } from "@/features/statement-transparency/services";

export interface RenderOptions {
  audience: "internal" | "owner";
}

export async function renderOwnerStatementPdf(
  statementId: string,
  opts: RenderOptions,
): Promise<{ buffer: Buffer; filename: string } | null> {
  const statement = await getOwnerStatementById(statementId);
  if (!statement) return null;

  // One line for all salaries in both: the team's copy is easily passed on to the owner.
  const lines = salariesAsOneLine(await listStatementLines(statementId, { ownerVisibleOnly: opts.audience === "owner" }), "amountMinor");

  const generatedAt = new Date().toISOString().slice(0, 19).replace("T", " ") + " UTC";

  // Prompt 110 — best-effort transparency snapshot.  When the snapshot
  // exists the PDF uses its owner-safe headline + summary + bullets;
  // otherwise the renderer falls back to the deterministic explanation
  // generator (existing pre-110 behaviour).
  const snapshot = await getStatementExplanationSnapshot(statementId);
  const explanationSnapshot = snapshot
    ? {
        headline: snapshot.headline,
        summary: snapshot.summary,
        bulletPoints: Array.isArray(snapshot.bulletPoints)
          ? (snapshot.bulletPoints as string[])
          : [],
        payoutExplanation: snapshot.payoutExplanation,
        warningExplanation: snapshot.warningExplanation,
      }
    : null;

  // Cast to the DocumentProps element type that `renderToBuffer` expects.
  // getOwnerStatementById is scoped by requireOrgId(), so this IS the statement's org.
  const brand = await getOrgBranding(await requireOrgId());
  const element = React.createElement(OwnerStatementPdf, {
    statement,
    lines,
    audience: opts.audience,
    generatedAt,
    explanationSnapshot,
    brand,
  }) as React.ReactElement<DocumentProps>;

  const buffer = await renderToBuffer(element);

  return { buffer, filename: statementPdfFilename(statement, brand.displayName) };
}
