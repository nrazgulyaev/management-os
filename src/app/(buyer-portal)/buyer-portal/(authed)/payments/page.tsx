import { showDate } from "@/lib/display";
import { EmptyState } from "@/components/ui/empty-state";
import { PortalHeading } from "@/components/layout/portal-page-header";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { and, asc, eq, inArray } from "drizzle-orm";
import { BuyerShell } from "@/components/buyer-portal/buyer-shell";
import { getDb } from "@/lib/db/client";
import { getBuyerSession } from "@/lib/buyer-portal/session";
import { buyerUnitAssignments } from "@/lib/db/schema/buyers";
import {
  paymentIntents,
  paymentProcessorConnections,
} from "@/lib/db/schema/payment-processors";
import { contractGroups, contractMilestones } from "@/lib/db/schema/sales";
import { villas } from "@/lib/db/schema/projects";
import { SplitBar } from "@/components/portal/portal-blocks";
import { PaymentDate, usd } from "@/components/buyer-portal/villa-blocks";
import {
  getBuyerInvoices,
  type BuyerInvoice,
  type BuyerInvoiceState,
} from "@/lib/buyer-portal/invoices";
import {
  getBuyerReceiptsByMilestone,
  type BuyerReceipt,
} from "@/lib/buyer-portal/receipts";
import { MarkPaidButton } from "./_mark-paid-button";
import { PayOnlineButton } from "./_pay-online-button";

export const metadata: Metadata = { title: "Payments · Buyer Portal" };
export const dynamic = "force-dynamic";

type MilestoneRow = {
  id: string;
  sequence: number;
  name: string;
  status: string;
  expectedAmountUsdMinor: bigint;
  paidAmountUsdMinor: bigint;
  expectedDueDate: string | null;
  paidAt: Date | null;
  /** True when the org has a configured + active Xendit connection. */
  onlinePayEnabled: boolean;
  /** True when an unexpired online checkout is already open. */
  hasOpenCheckout: boolean;
};

type VillaLadder = {
  villaId: string;
  villaLabel: string;
  villaStatus: string;
  milestones: MilestoneRow[];
};

const STATUS_LABEL: Record<string, string> = {
  paid: "Paid",
  partially_paid: "Partly paid",
  overdue: "Overdue",
  invoiced: "Invoiced",
  waived: "Waived",
  cancelled: "Cancelled",
};

/** Money that is asked for now, so its payment buttons are always in view. */
const DUE_STATUSES = new Set(["invoiced", "partially_paid", "overdue"]);

const PAYABLE_STATUSES = new Set([
  "pending",
  "pre_invoiced",
  "invoiced",
  "partially_paid",
  "overdue",
]);

const INVOICE_LABEL: Record<BuyerInvoiceState, string> = {
  paid: "paid",
  due: "to pay",
  overdue: "overdue",
  void: "cancelled",
};

export default async function BuyerPaymentsPage() {
  const session = await getBuyerSession();
  if (!session) redirect("/buyer-portal/login");
  const db = getDb();
  if (!db) redirect("/buyer-portal/login");
  const buyer = session;

  // 1. The buyer's assigned villas.
  const assignments = await db
    .select({
      unitId: buyerUnitAssignments.unitId,
      status: buyerUnitAssignments.status,
    })
    .from(buyerUnitAssignments)
    .where(eq(buyerUnitAssignments.buyerId, buyer.buyerId));

  const unitIds = assignments.map((a) => a.unitId);

  // Villa display labels (unit code / name) for each assigned villa.
  const villaRows =
    unitIds.length > 0
      ? await db
          .select({
            id: villas.id,
            unitCode: villas.unitCode,
            name: villas.name,
          })
          .from(villas)
          .where(inArray(villas.id, unitIds))
      : [];
  const villaById = new Map(villaRows.map((v) => [v.id, v]));

  // 2. Contract groups for those villas (one ladder source per villa).
  const groups =
    unitIds.length > 0
      ? await db
          .select({
            id: contractGroups.id,
            villaId: contractGroups.villaId,
            organizationId: contractGroups.organizationId,
          })
          .from(contractGroups)
          .where(inArray(contractGroups.villaId, unitIds))
      : [];
  const groupIds = groups.map((g) => g.id);
  const villaIdByGroupId = new Map(groups.map((g) => [g.id, g.villaId]));
  const orgIdByGroupId = new Map(groups.map((g) => [g.id, g.organizationId]));

  // Online payment availability: orgs with a configured + ACTIVE Xendit
  // connection unlock "Pay online" (Xendit hosted invoice — QRIS,
  // e-wallets, bank Virtual Accounts). Without one, the manual
  // "Mark as paid" flow below is the only path — unchanged.
  const orgIds = [
    ...new Set(groups.map((g) => g.organizationId).filter(Boolean)),
  ] as string[];
  const activeXenditOrgRows =
    orgIds.length > 0
      ? await db
          .select({
            organizationId: paymentProcessorConnections.organizationId,
          })
          .from(paymentProcessorConnections)
          .where(
            and(
              inArray(paymentProcessorConnections.organizationId, orgIds),
              eq(paymentProcessorConnections.provider, "xendit"),
              eq(paymentProcessorConnections.status, "active"),
            ),
          )
      : [];
  const onlinePayOrgIds = new Set(
    activeXenditOrgRows.map((r) => r.organizationId),
  );

  // 3. Milestones for those groups, ordered by sequence (the ladder).
  const milestoneRows =
    groupIds.length > 0
      ? await db
          .select({
            id: contractMilestones.id,
            contractGroupId: contractMilestones.contractGroupId,
            sequence: contractMilestones.sequence,
            name: contractMilestones.name,
            status: contractMilestones.status,
            expectedAmountUsdMinor: contractMilestones.expectedAmountUsdMinor,
            paidAmountUsdMinor: contractMilestones.paidAmountUsdMinor,
            expectedDueDate: contractMilestones.expectedDueDate,
            paidAt: contractMilestones.paidAt,
          })
          .from(contractMilestones)
          .where(inArray(contractMilestones.contractGroupId, groupIds))
          .orderBy(
            asc(contractMilestones.contractGroupId),
            asc(contractMilestones.sequence),
          )
      : [];

  // Open online checkouts per milestone ("Resume online payment" label).
  const milestoneIds = milestoneRows.map((m) => m.id);
  const openIntentRows =
    milestoneIds.length > 0 && onlinePayOrgIds.size > 0
      ? await db
          .select({
            linkedContractMilestoneId:
              paymentIntents.linkedContractMilestoneId,
          })
          .from(paymentIntents)
          .where(
            and(
              inArray(paymentIntents.linkedContractMilestoneId, milestoneIds),
              inArray(paymentIntents.lifecycleState, [
                "created",
                "processing",
                "requires_action",
              ]),
            ),
          )
      : [];
  const openCheckoutMilestoneIds = new Set(
    openIntentRows
      .map((r) => r.linkedContractMilestoneId)
      .filter((id): id is string => Boolean(id)),
  );

  // Group milestones by villa (via group → villa).
  const ladderByVilla = new Map<string, VillaLadder>();
  for (const a of assignments) {
    const v = villaById.get(a.unitId);
    ladderByVilla.set(a.unitId, {
      villaId: a.unitId,
      villaLabel: v?.name ?? v?.unitCode ?? `Villa ${a.unitId.slice(0, 8)}`,
      villaStatus: a.status,
      milestones: [],
    });
  }
  for (const m of milestoneRows) {
    const villaId = villaIdByGroupId.get(m.contractGroupId);
    if (!villaId) continue;
    const ladder = ladderByVilla.get(villaId);
    if (!ladder) continue;
    const orgId = orgIdByGroupId.get(m.contractGroupId) ?? null;
    ladder.milestones.push({
      id: m.id,
      sequence: m.sequence,
      name: m.name,
      status: m.status,
      expectedAmountUsdMinor: m.expectedAmountUsdMinor,
      paidAmountUsdMinor: m.paidAmountUsdMinor,
      expectedDueDate: m.expectedDueDate,
      paidAt: m.paidAt,
      onlinePayEnabled: orgId !== null && onlinePayOrgIds.has(orgId),
      hasOpenCheckout: openCheckoutMilestoneIds.has(m.id),
    });
  }

  const ladders = [...ladderByVilla.values()];
  const hasAnyMilestones = ladders.some((l) => l.milestones.length > 0);

  // Issued invoices (operator-issued, read-only here). Map by milestone so each
  // ladder row can surface its invoice number + due/paid state.
  const buyerInvoices = await getBuyerInvoices(buyer.buyerId);
  const invoiceByMilestone = new Map<string, BuyerInvoice>();
  for (const inv of buyerInvoices) {
    // Newest first from the query; keep the first (latest) per milestone.
    if (!invoiceByMilestone.has(inv.contractMilestoneId)) {
      invoiceByMilestone.set(inv.contractMilestoneId, inv);
    }
  }

  // Receipts generated when a milestone was marked paid, keyed by milestone so a
  // paid row can link straight to its receipt in the buyer doc vault.
  const receiptByMilestone: Map<string, BuyerReceipt> =
    await getBuyerReceiptsByMilestone(buyer.buyerId);

  return (
    <BuyerShell buyerName={buyer.displayName} buyerCode={buyer.buyerCode}>
      <PortalHeading
        title="Payments"
        lead={<>Your installment schedule for each villa you are purchasing. Confirm a
          payment once you have transferred the money, and our team checks it
          against the contract.</>}
      />

      {ladders.length === 0 ? (
        <div className="card">
          <EmptyState variant="first-run" title="No villas assigned yet" />
        </div>
      ) : !hasAnyMilestones ? (
        <div className="card">
          <EmptyState variant="first-run" title="Your payment schedule has not been issued yet" body="It appears here once your contract milestones are set up." />
        </div>
      ) : (
        ladders.map((ladder) => {
          const expected = ladder.milestones.reduce((sum, m) => sum + m.expectedAmountUsdMinor, 0n);
          const paid = ladder.milestones.reduce((sum, m) => sum + m.paidAmountUsdMinor, 0n);
          const left = expected > paid ? expected - paid : 0n;
          const nextId = ladder.milestones.find((m) => PAYABLE_STATUSES.has(m.status))?.id;
          return (
            <section key={ladder.villaId} className="soft-card pay-card">
              <SplitBar
                title={ladder.villaLabel}
                total={usd(expected)}
                parts={[
                  { label: "Paid", display: usd(paid), value: Number(paid), tone: "main" },
                  { label: "Left to pay", display: usd(left), value: Number(left), tone: "rest" },
                ]}
              />
              {ladder.milestones.length === 0 ? (
                <p className="empty-note">No payments scheduled yet.</p>
              ) : (
                <ol className="soft-list">
                  {ladder.milestones.map((m) => {
                    const invoice = invoiceByMilestone.get(m.id);
                    const receipt = receiptByMilestone.get(m.id);
                    const actions = PAYABLE_STATUSES.has(m.status) && (
                      <div className="pay-acts">
                        {m.onlinePayEnabled && <PayOnlineButton milestoneId={m.id} hasOpenCheckout={m.hasOpenCheckout} />}
                        <MarkPaidButton milestoneId={m.id} />
                      </div>
                    );
                    const isNext = m.id === nextId;
                    return (
                      <li key={m.id} data-next={isNext ? "" : undefined}>
                        <PaymentDate dueDate={m.expectedDueDate} late={m.status === "overdue"} />
                        <div className="desk-main">
                          <span className="desk-title">{m.name}</span>
                          <span className="desk-note">
                            {m.status === "paid" && m.paidAt
                              ? `Paid on ${showDate(m.paidAt)}`
                              : m.expectedDueDate ? `Due ${showDate(m.expectedDueDate)}` : "No due date"}
                            {m.paidAmountUsdMinor > 0n && m.status !== "paid" && `, ${usd(m.paidAmountUsdMinor)} paid so far`}
                          </span>
                          {invoice && (
                            <span className="desk-note">
                              Invoice {invoice.invoiceNumber}, {INVOICE_LABEL[invoice.state]}
                              {invoice.state !== "paid" && invoice.state !== "void" && ` by ${showDate(invoice.dueDate)}`}
                            </span>
                          )}
                          {receipt && (
                            <Link href="/buyer-portal/documents" className="desk-note underline">
                              {receipt.receiptNumber ? `Receipt ${receipt.receiptNumber}` : "Payment receipt"}
                            </Link>
                          )}
                          {(isNext || DUE_STATUSES.has(m.status)) ? actions : actions && (
                            <details className="pay-early"><summary>Pay early</summary>{actions}</details>
                          )}
                        </div>
                        <span className="pay-sum">
                          <b className="desk-sum">{usd(m.expectedAmountUsdMinor)}</b>
                          <small>{isNext && !DUE_STATUSES.has(m.status) ? "Next to pay" : (STATUS_LABEL[m.status] ?? "Later")}</small>
                        </span>
                      </li>
                    );
                  })}
                </ol>
              )}
            </section>
          );
        })
      )}

      <p className="text-[13.5px] text-ink-tertiary">
        {onlinePayOrgIds.size > 0 ? (
          <>
            “Pay online” opens a secure checkout (QRIS, e-wallets, bank
            virtual accounts; processed by Xendit, charged in IDR at your
            contract rate). You can also transfer via the instructions in
            your contract and confirm with “Mark as paid”.
          </>
        ) : (
          <>
            Online payment is not switched on for your project yet. For
            now, please transfer via the instructions in your contract and
            confirm here.
          </>
        )}
      </p>
    </BuyerShell>
  );
}
