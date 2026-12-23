// Phase 4 #5 - scheduled AI agents: per-org key / plan gating / unified ledger,
// run against a THROWAWAY local Postgres (refuses any other URL). The LLM is a
// stubbed global fetch - no network, no paid calls. Needs 0085/0086/0090/0095/0141
// applied (subscription + org_ai_agent_config tables). Run:
//   env -i PATH="$PATH" HOME="$HOME" NODE_ENV=test AI_DRY_RUN=1 ANTHROPIC_API_KEY=platform-key-xxxx \
//     STAY_LINK_KMS_SECRET=0123456789abcdef0123456789abcdef0123 \
//     DATABASE_URL=postgres://postgres@localhost:54329/t_ai \
//     npx tsx --conditions=react-server scripts/integration/ai-scheduler.mts
import postgres from "postgres";
const LOCAL = process.env.DATABASE_URL!;
if (!LOCAL.includes("localhost:54329")) throw new Error("refusing: not the local test DB");
const sql = postgres(LOCAL, { max: 1 });
const { runAgent } = await import("../../src/lib/development/server/ai/agent-runner");
const { resolveAgentReadiness } = await import("../../src/features/ai-agents/agent-readiness");
const { encryptCredentials } = await import("../../src/lib/channel-manager/credentials-crypto");

let fails = 0;
const check = (name: string, ok: boolean, extra = "") => {
  console.log(ok ? "PASS" : "FAIL", name, extra);
  if (!ok) fails++;
};
const tag = Math.random().toString(36).slice(2, 8);
const AGENT = "daily_digest";

// ---- stub the Anthropic HTTP call; record which key was used ----
const fetchKeys: string[] = [];
globalThis.fetch = (async (_url: unknown, init: { headers: Record<string, string> }) => {
  fetchKeys.push(init.headers["x-api-key"]);
  return new Response(
    JSON.stringify({
      model: "claude-sonnet-4-5",
      content: [{ type: "text", text: "stubbed digest" }],
      usage: { input_tokens: 100, output_tokens: 50 },
      stop_reason: "end_turn",
    }),
    { status: 200, headers: { "content-type": "application/json" } },
  );
}) as unknown as typeof fetch;

await sql`set session_replication_role = replica`;
const mkOrg = async (n: string) =>
  (await sql`insert into organizations (organization_code, name, organization_type) values (${n + tag}, ${n}, 'developer_client') returning id`)[0].id as string;
const A = await mkOrg("A"); // pro, no key  -> dry-run (platform key blocked by AI_DRY_RUN)
const B = await mkOrg("B"); // basic plan (no ai flag) -> not in plan
const C = await mkOrg("C"); // pro, agent switched off
const D = await mkOrg("D"); // pro, own key -> live despite AI_DRY_RUN=1
for (const [o, plan] of [[A, "pro"], [B, "basic"], [C, "pro"], [D, "pro"]] as const) {
  await sql`insert into org_subscriptions (organization_id, plan_code, status) values (${o}, ${plan}, 'active')`;
}
await sql`insert into org_ai_agent_config (organization_id, agent_key, is_enabled) values (${C}, ${AGENT}, false)`;
const ORG_KEY = "sk-ant-ORG-D-key";
const blob = encryptCredentials(JSON.stringify({ apiKey: ORG_KEY }), process.env.STAY_LINK_KMS_SECRET!);
await sql`insert into org_ai_agent_config (organization_id, agent_key, is_enabled, provider, model, api_key_encrypted, api_key_set_at)
  values (${D}, ${AGENT}, true, 'anthropic', 'claude-sonnet-4-5', ${sql.json(blob as never)}, now())`;
await sql`insert into agent_configurations (agent_key, display_name, agent_type, system_prompt, user_prompt_template, is_active)
  values (${AGENT}, 'Daily', 'daily_digest', 's', 'u', true) on conflict (agent_key) do update set is_active = true`;
await sql`set session_replication_role = origin`;

const counts = async (o: string) => {
  const [r] = await sql`select
    (select count(*) from ai_assistant_runs where organization_id=${o})::int runs,
    (select count(*) from agent_invocation_log where organization_id=${o})::int inv,
    (select count(*) from agent_outputs where organization_id=${o})::int outs,
    (select coalesce(sum(total_runs),0) from ai_org_usage_monthly where organization_id=${o})::int usage`;
  return r;
};
const run = (org: string, useLlm: boolean) =>
  runAgent({
    organizationId: org,
    agentKey: AGENT,
    projectId: null,
    invocationType: "cron_recurring",
    buildOutput: async ({ complete }) => {
      let summary = "rule based";
      if (useLlm) {
        const r = await complete({ messages: [{ role: "user", content: "digest" }], inputSummary: "digest" });
        if (r.ok) summary = r.response.content;
        else throw new Error(`complete failed: ${r.reason} ${r.message}`);
      }
      return { outputCategory: "daily_digest", title: "t", summary, detailedOutput: {}, recommendedActions: [] };
    },
  });

// A - entitled, enabled, no org key; platform key blocked by AI_DRY_RUN -> dry-run, still ledgered.
const rA = await run(A, false);
const cA = await counts(A);
const [lgA] = await sql`select run_type, model, status, total_tokens from ai_assistant_runs where organization_id=${A}`;
check("A dry-run ok", rA.ok && rA.status === "dry_run", rA.status);
check("A ledger row in ai_assistant_runs (scheduled/rule-based-dry-run)", cA.runs === 1 && lgA.run_type === "scheduled" && lgA.model === "rule-based-dry-run");
check("A inv+output carry org", cA.inv === 1 && cA.outs === 1);
check("A dry-run does NOT bump ai_org_usage_monthly", cA.usage === 0);

// B - plan has no ai flag -> skipped, nothing written.
const rB = await run(B, false);
const cB = await counts(B);
check("B not in plan -> skipped, zero rows", rB.status === "skipped" && rB.error === "not_in_plan" && cB.runs + cB.inv + cB.outs + cB.usage === 0);

// C - agent disabled by org -> skipped.
const rC = await run(C, false);
const cC = await counts(C);
check("C disabled by org -> skipped, zero rows", rC.status === "skipped" && rC.error === "disabled_by_org" && cC.runs + cC.inv + cC.outs + cC.usage === 0);

// D - own key: live even with AI_DRY_RUN=1; goes through aiExecute with the ORG key.
const rD = await run(D, true);
const cD = await counts(D);
const [lgD] = await sql`select run_type, model, status, prompt_tokens, completion_tokens from ai_assistant_runs where organization_id=${D}`;
const [uD] = await sql`select total_runs, total_prompt_tokens::text p, total_completion_tokens::text c from ai_org_usage_monthly where organization_id=${D}`;
const [ivD] = await sql`select provider_used, status, cost_minor::text cm from agent_invocation_log where organization_id=${D}`;
check("D live run completed", rD.ok && rD.status === "completed", `${rD.status} ${rD.error ?? ""}`);
check("D provider got the ORG key (not platform)", fetchKeys.length === 1 && fetchKeys[0] === ORG_KEY, fetchKeys.join(","));
check("D exactly ONE ledger row (no double count), run_type scheduled", cD.runs === 1 && lgD.run_type === "scheduled" && lgD.status === "succeeded" && lgD.prompt_tokens === 100 && lgD.completion_tokens === 50);
check("D ai_org_usage_monthly bumped once with tokens", uD && uD.total_runs === 1 && uD.p === "100" && uD.c === "50");
check("D invocation log provider anthropic, status completed", ivD.provider_used === "anthropic" && ivD.status === "completed", `${ivD.provider_used}/${ivD.status}/cost ${ivD.cm}`);

// Tenancy: the other orgs' ledgers untouched by D's run.
const cA2 = await counts(A);
check("D run did not touch org A's ledger", cA2.runs === 1 && cA2.usage === 0);

// Readiness (hub badges) - honest status per org.
const st = async (o: string) => (await resolveAgentReadiness(o, [AGENT])).get(AGENT)!;
const [sA, sB, sC, sD] = [await st(A), await st(B), await st(C), await st(D)];
check("readiness A = dry_run", sA.status === "dry_run", sA.status);
check("readiness B = not_in_plan", sB.status === "not_in_plan", sB.status);
check("readiness C = off", sC.status === "off", sC.status);
check("readiness D = live + last real run", sD.status === "live" && sD.lastRealRunAt !== null, `${sD.status} ${sD.lastRealRunAt}`);
check("readiness A has no 'last real run' (dry-run only)", sA.lastRealRunAt === null);

await sql.end();
console.log(fails === 0 ? "ALL PASS" : `${fails} FAILED`);
process.exit(fails === 0 ? 0 : 1);
