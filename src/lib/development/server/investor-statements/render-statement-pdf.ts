import "server-only";

import * as React from "react";
import { renderToBuffer, type DocumentProps } from "@react-pdf/renderer";
import { getOrgBranding } from "@/lib/branding/branding-queries";
import { InvestorStatementPdf } from "./statement-pdf";
import {
  loadInvestorStatement,
  loadInvestorWithholding,
  loadStatementInvestor,
} from "./statement-queries";

/**
 * Renders the statement PDF for one (org, investor, range). Returns null
 * when the investor is not in the org. The caller is responsible for
 * resolving org + investor from a trusted session, never from the client.
 */
export async function renderInvestorStatementPdf(
  organizationId: string,
  investorId: string,
  from: string,
  to: string,
): Promise<{ buffer: Buffer; filename: string } | null> {
  const inv = await loadStatementInvestor(organizationId, investorId);
  if (!inv) return null;
  const [statement, withholding] = await Promise.all([
    loadInvestorStatement(organizationId, investorId, from, to),
    loadInvestorWithholding(organizationId, investorId, from, to),
  ]);
  if (!statement || !withholding) return null;
  const element = React.createElement(InvestorStatementPdf, {
    data: {
      organizationName: inv.organizationName,
      brand: await getOrgBranding(organizationId),
      investorName: inv.legalName,
      investorCode: inv.code,
      taxResidency: inv.taxResidency,
      statement,
      withholding,
      generatedAt: new Date().toISOString().replace("T", " ").slice(0, 16) + " UTC",
    },
  }) as React.ReactElement<DocumentProps>;
  const buffer = await renderToBuffer(element);
  const safe = inv.code.toLowerCase().replace(/[^a-z0-9-]/g, "-");
  return { buffer, filename: `capital-account-${safe}-${from}_${to}.pdf` };
}
