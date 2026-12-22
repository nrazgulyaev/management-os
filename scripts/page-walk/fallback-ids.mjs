// Real ids for dynamic routes that no rendered page links to: route pattern ->
// [table, column]. A second entry is the parent param (e.g. the project slug).
export const ID_SOURCES = {
  "/investor-portal/wallet/[commitmentId]": ["investor_wallets", "commitment_id"],
  "/development-os/projects/[slug]/risks/[code]": ["project_risks", "risk_code", ["projects", "slug"]],
  "/development-os/projects/[slug]/schedule/tasks/[code]": ["project_tasks", "task_code", ["projects", "slug"]],
  "/accept-invitation/[token]": ["team_invitations", "token"],
  "/buyer-portal/contract/esign/[id]": ["esign_envelopes", "id"],
  "/buyer-portal/reports/[id]": ["buyer_progress_reports", "id"],
  "/dashboard/ai/[agentCode]/outputs/[outputCode]": ["agent_outputs", "output_code"],
  "/dashboard/bookings/[id]/edit": ["bookings", "id"],
  "/dashboard/digests/[id]": ["executive_digests", "id"],
  "/dashboard/direct-bookings/deposits/[id]": ["direct_booking_deposits", "id"],
  "/dashboard/direct-bookings/reconciliation/[id]": ["direct_booking_finance_links", "id"],
  "/dashboard/finance/disputes/[id]": ["statement_reconciliation_warnings", "id"],
  "/dashboard/guest-journey/rules/[id]": ["guest_journey_rules", "id"],
  "/dashboard/guest-services/catalog/[id]": ["guest_services", "id"],
  "/dashboard/guest-services/categories/[id]": ["guest_service_categories", "id"],
  "/dashboard/guest-services/orders/[id]": ["guest_service_orders", "id"],
  "/dashboard/guests/[id]": ["guests", "id"],
  "/dashboard/integrations/calendar-feeds/[id]": ["channel_calendar_feeds", "id"],
  "/dashboard/inventory/counts/[id]": ["inventory_counts", "id"],
  "/dashboard/inventory/items/[id]": ["inventory_items", "id"],
  "/dashboard/maintenance-intelligence/plans/[id]": ["villa_maintenance_plans", "id"],
  "/dashboard/operations/service-requests/[id]": ["service_requests", "id"],
  "/dashboard/owner-intelligence/bookings/[id]": ["owner_booking_summaries", "id"],
  "/dashboard/owner-intelligence/health/[villaId]": ["villa_health_snapshots", "villa_id"],
  "/dashboard/owner-stays/requests/[id]": ["owner_stay_requests", "id"],
  "/dashboard/owners/[id]/access": ["owners", "id"],
  "/dashboard/owners/[id]/edit": ["owners", "id"],
  "/dashboard/payments/providers/[id]": ["payment_processor_connections", "id"],
  "/dashboard/payroll/runs/[id]": ["payroll_runs", "id"],
  "/dashboard/procurement/orders/[id]": ["purchase_orders", "id"],
  "/dashboard/procurement/requests/[id]": ["purchase_requests", "id"],
  "/dashboard/service-fulfilment/fulfilments/[id]": ["guest_service_fulfilments", "id"],
  "/dashboard/service-fulfilment/vendors/[id]": ["service_vendors", "id"],
  "/dashboard/settings/support/[threadId]": ["support_threads", "id"],
  "/dashboard/utilities/accounts/[id]": ["utility_accounts", "id"],
  "/dashboard/villa-guides/wifi/[id]": ["villa_wifi_credentials", "id"],
  "/development-os/agent-digests/[id]": ["executive_digests", "id"],
  ...Object.fromEntries(["executive-business", "marketing-assistant", "procurement-analyst", "qs-cost-analyst", "tax-assistant", "weekly-plan"]
    .map((a) => [`/development-os/ai-agents/${a}/outputs/[code]`, ["agent_outputs", "output_code"]])),
  "/development-os/banking/[id]": ["bank_connections", "id"],
  "/development-os/bulk-import/jobs/[id]": ["bulk_import_jobs", "id"],
  "/development-os/cabinets/procurement-manager/rfqs/[id]": ["dev_os_purchase_requests", "id"],
  "/development-os/channels/[connectionId]": ["channel_connections", "id"],
  "/development-os/channels/[connectionId]/rates": ["channel_connections", "id"],
  "/development-os/channels/inbox/[reservationId]": ["channel_reservations", "id"],
  "/development-os/digests/[code]": ["executive_digests", "digest_code"],
  "/development-os/executive/risk/[id]": ["project_risks", "id"],
  "/development-os/finance/document-extractions/[id]": ["ai_document_extractions", "id"],
  "/development-os/finance/shared-costs/[id]": ["shared_cost_allocations", "id"],
  "/development-os/investors/[code]/capital-account": ["investors", "investor_code"],
  "/development-os/investors/[code]/statements": ["investors", "investor_code"],
  "/development-os/marketing/campaigns/[code]": ["marketing_campaigns", "campaign_code"],
  "/development-os/marketing/campaigns/[code]/costs": ["marketing_campaigns", "campaign_code"],
  "/development-os/marketing/connections/[id]": ["marketing_connections", "id"],
  "/development-os/marketing/content/[code]": ["content_pieces", "content_code"],
  "/development-os/marketing/conversations/[code]": ["sales_conversation_threads", "thread_code"],
  "/development-os/marketing/lead-sources/[key]": ["marketing_lead_sources", "source_key"],
  "/development-os/marketing/performance/[managerId]": ["app_users", "id"],
  "/development-os/materials/deliveries/[deliveryCode]": ["material_deliveries", "delivery_code"],
  "/development-os/method-statements/[code]": ["method_statements", "statement_code"],
  "/development-os/platform/organizations/[code]": ["organizations", "organization_code"],
  "/development-os/procurement/purchase-requests/[code]": ["dev_os_purchase_requests", "request_code"],
  "/development-os/procurement/quotation-comparison/[requestCode]": ["dev_os_purchase_requests", "request_code"],
  "/development-os/project-cycle/[code]": ["project_cycle_recommendations", "recommendation_code"],
  "/development-os/projects/[slug]/boq/[lineId]": ["boq_items", "id", ["projects", "slug"]],
  "/development-os/projects/[slug]/change-orders/[code]": ["change_orders", "change_order_code", ["projects", "slug"]],
  "/development-os/projects/[slug]/company/[id]": ["project_company_structures", "id", ["projects", "slug"]],
  "/development-os/projects/[slug]/decisions/[code]": ["project_decisions", "decision_code", ["projects", "slug"]],
  "/development-os/projects/[slug]/permits/[id]": ["project_permits", "id", ["projects", "slug"]],
  "/development-os/projects/[slug]/rfis/[id]": ["rfis", "id", ["projects", "slug"]],
  "/development-os/qa-qc/[code]": ["qa_qc_issues", "issue_code"],
  "/development-os/qa-qc/[code]/inspect": ["qa_qc_issues", "issue_code"],
  "/development-os/quality-standards/[code]": ["quality_standards", "standard_code"],
  "/development-os/residual-inventory/[unitId]": ["residual_inventory_units", "unit_id"],
  "/development-os/risk-radar/[code]": ["risk_radar_alerts", "alert_code"],
  "/development-os/safety/[id]": ["safety_incidents", "id"],
  "/development-os/schedule/calendars/[code]": ["working_calendars", "calendar_code"],
  "/development-os/schedule/resources/[code]": ["resource_pools", "resource_code"],
  "/development-os/specifications/[code]": ["specifications", "spec_code"],
  "/field/tasks/[id]": ["operation_tasks", "id"],
  "/investor-portal/capital-calls/[id]": ["capital_calls", "id"],
  "/investor-portal/data-room/[id]": ["data_rooms", "id"],
  "/investor-portal/distributions/[id]": ["distributions", "id"],
  "/investor-portal/esign/[id]": ["esign_envelopes", "id"],
  "/investor-portal/updates/[id]": ["investor_updates", "id"],
  "/owner/bookings/[id]": ["owner_booking_summaries", "id"],
  "/owner/statements/[id]": ["owner_statements", "id"],
  "/owner/stays/[id]": ["owner_stay_requests", "id"],
  "/owner/villas/[id]/calendar": ["ownership_shares", "villa_id"],
  "/owner/villas/[id]/health": ["ownership_shares", "villa_id"],
  "/owner/villas/[id]/revenue": ["ownership_shares", "villa_id"],
  "/owner/villas/[id]/timeline": ["ownership_shares", "villa_id"],
  "/platform/[orgCode]": ["organizations", "organization_code"],
  "/platform/agents/[id]": ["platform_agent_configs", "id"],
  "/platform/billing/[orgCode]": ["organizations", "organization_code"],
  "/platform/support/[threadId]": ["support_threads", "id"],
  "/platform/users/[id]": ["app_users", "id"],
  "/stay/[token]/requests/[code]": ["service_requests", "request_code"],
  "/stay/[token]/services/orders/[id]": ["guest_service_orders", "id"],
  "/vendor/service/[token]": ["service_vendor_tokens", "id"],
  "/vendor/service/[token]/invoice": ["service_vendor_tokens", "id"],
  // parents of the /projects/[slug]/... pages
  "/development-os/projects/[slug]/": ["projects", "slug"],
};

async function columnsOf(sql, table) {
  return (await sql`select column_name from information_schema.columns where table_schema = 'public' and table_name = ${table}`).map((r) => r.column_name);
}

/** One value of table.column belonging to `orgId` (or any row of a global table). */
async function value(sql, table, column, orgId) {
  const cols = await columnsOf(sql, table);
  if (!cols.includes(column)) return null;
  let rows;
  if (table === "organizations") rows = await sql`select ${sql(column)}::text v from organizations where id = ${orgId}`;
  else if (cols.includes("organization_id")) rows = await sql`select ${sql(column)}::text v from ${sql(table)} where organization_id = ${orgId} and ${sql(column)} is not null order by 1 limit 1`;
  else if (table === "projects") rows = [];
  else rows = await sql`select ${sql(column)}::text v from ${sql(table)} where ${sql(column)} is not null order by 1 limit 1`;
  return rows[0]?.v ?? null;
}

export async function fallbackIds(sql, pattern, orgId, fx) {
  if (fx.ids?.[pattern]) return fx.ids[pattern];
  // agent codes are constants in the app, not rows
  if (pattern === "/development-os/ai-agents/[agentCode]") return ["qs-cost-analyst"];
  if (pattern === "/development-os/agents/[agentCode]") return [await value(sql, "platform_agent_configs", "agent_code", orgId)];
  const nested = pattern.startsWith("/development-os/projects/[slug]/");
  const src = ID_SOURCES[pattern] ?? (nested ? ["projects", "slug"] : null);
  if (!src) return null;
  const [table, column, parent] = src;
  const own = await value(sql, table, column, orgId);
  if (own === null) return null;
  const params = pattern.match(/\[[^\]]+\]/g);
  if (params.length === 1) return [own];
  // two params: the token / agent code / project slug first
  if (params[0] === "[token]") return fx.tokens.stay ? [fx.tokens.stay, own] : null;
  if (parent) {
    const p = await value(sql, parent[0], parent[1], orgId);
    return p === null ? null : [p, own];
  }
  return ["executive-business", own];
}
