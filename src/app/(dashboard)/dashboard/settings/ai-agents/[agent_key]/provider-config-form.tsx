"use client";

import { askConfirm } from "@/components/ui/ask";
import { Field } from "@/components/admin/form-shell";
import { Button } from "@/components/ui/button";
import { showDate, showMoment } from "@/lib/display";
import { useState, useTransition } from "react";
import {
  setAgentProviderConfigAction,
  testAgentConnectionAction,
  clearAgentApiKeyAction,
  type SetAgentProviderConfigResult,
  type TestAgentConnectionResult,
} from "@/features/ai-agents/agent-provider-actions";
import type { ConfigurableAgentKey } from "@/features/ai-agents/agent-config-keys";

/** Whose AI account this assistant uses: company, model and a key that is stored encrypted. */

const PROVIDERS = [
  { value: "anthropic", label: "Anthropic (Claude)" },
  { value: "openai", label: "OpenAI (GPT)" },
  { value: "gemini", label: "Google Gemini" },
] as const;

interface Props {
  agentKey: ConfigurableAgentKey;
  currentProvider: "anthropic" | "openai" | "gemini" | null;
  currentModel: string | null;
  hasApiKey: boolean;
  apiKeySetAt: string | null;
  lastTestStatus: "ok" | "failed" | null;
  lastTestAt: string | null;
  lastTestError: string | null;
}

export function ProviderConfigForm({
  agentKey,
  currentProvider,
  currentModel,
  hasApiKey,
  apiKeySetAt,
  lastTestStatus,
  lastTestAt,
  lastTestError,
}: Props) {
  const [pending, startTransition] = useTransition();
  const [provider, setProvider] = useState<string>(currentProvider ?? "");
  const [model, setModel] = useState<string>(currentModel ?? "");
  const [apiKey, setApiKey] = useState<string>("");
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [testResult, setTestResult] = useState<TestAgentConnectionResult | null>(
    null,
  );

  function handleSave(): void {
    setError(null);
    setSuccess(null);
    setTestResult(null);
    startTransition(async () => {
      const result: SetAgentProviderConfigResult =
        await setAgentProviderConfigAction({
          agentKey,
          provider:
            provider === "" ? null : (provider as "anthropic" | "openai" | "gemini"),
          model: model.trim().length === 0 ? null : model.trim(),
          apiKey: apiKey.length === 0 ? null : apiKey,
        });
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setApiKey(""); // wipe the typed key from the field
      setSuccess(
        result.hasKey
          ? "Saved. The key is stored encrypted. Test the connection now."
          : "Saved.",
      );
    });
  }

  function handleTest(): void {
    if (provider === "") {
      setError("Choose an AI company first.");
      return;
    }
    setError(null);
    setSuccess(null);
    setTestResult(null);
    startTransition(async () => {
      const result = await testAgentConnectionAction({
        agentKey,
        provider: provider as "anthropic" | "openai" | "gemini",
        apiKey: apiKey.length > 0 ? apiKey : undefined,
        model: model.trim().length > 0 ? model.trim() : undefined,
      });
      setTestResult(result);
      if (!result.ok) setError(result.error);
    });
  }

  async function handleClear(): Promise<void> {
    if (
      !(await askConfirm("Remove the saved key? This assistant will use the shared account instead.", "Remove key", { danger: true }))
    ) {
      return;
    }
    setError(null);
    setSuccess(null);
    setTestResult(null);
    startTransition(async () => {
      const result = await clearAgentApiKeyAction({ agentKey });
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setApiKey("");
      setSuccess("The key is removed. The shared account is used.");
    });
  }

  const testedAt = lastTestAt ? ` ${showMoment(lastTestAt)}` : "";
  const test = testResult
    ? testResult.ok
      ? { ok: true, text: `The connection works: ${testResult.model} answered.` }
      : null // the reason is shown as the error below
    : lastTestStatus === "ok"
      ? { ok: true, text: `The connection worked${testedAt}.` }
      : lastTestStatus === "failed"
        ? { ok: false, text: `The connection failed${testedAt}.${lastTestError ? ` The AI company said: ${lastTestError}` : ""}` }
        : null;

  return (
    <>
      <div className="sheet-row">
        <Field label="AI company">
          <select value={provider} onChange={(e) => setProvider(e.target.value)} disabled={pending}>
            <option value="">Use system default (shared account)</option>
            {PROVIDERS.map((p) => (
              <option key={p.value} value={p.value}>
                {p.label}
              </option>
            ))}
          </select>
        </Field>
        {provider !== "" && (
          <Field label="Model" hint="Its exact name from the AI company. Empty means their usual one.">
            <input
              type="text"
              name="ai-model-id"
              autoComplete="off"
              autoCapitalize="off"
              spellCheck={false}
              data-1p-ignore
              data-lpignore="true"
              value={model}
              onChange={(e) => setModel(e.target.value)}
              placeholder="Usual model"
              maxLength={120}
              disabled={pending}
            />
          </Field>
        )}
      </div>
      {provider !== "" && (
        <Field label="Secret key" hint={hasApiKey ? `A key is saved${apiKeySetAt ? ` since ${showDate(apiKeySetAt)}` : ""}. Leave empty to keep it.` : "From your account at the AI company. We store it encrypted and never show it again."}>
          <input
            type="password"
            name="ai-provider-api-key"
            data-1p-ignore
            data-lpignore="true"
            value={apiKey}
            onChange={(e) => setApiKey(e.target.value)}
            placeholder={hasApiKey ? "••••••••••••" : "Paste the key"}
            maxLength={500}
            autoComplete="off"
            spellCheck={false}
            disabled={pending}
          />
        </Field>
      )}
      {error && (
        <p className="sheet-problem" role="alert">
          {error}
        </p>
      )}
      {!error && success && (
        <p className="sheet-note" role="status">
          {success}
        </p>
      )}
      {!error && !success && test && <p className={test.ok ? "sheet-note" : "sheet-problem"}>{test.text}</p>}
      <div className="sheet-foot">
        {hasApiKey && (
          <Button type="button" variant="ghost" disabled={pending} onClick={handleClear}>
            Remove the key
          </Button>
        )}
        {provider !== "" && (
          <Button type="button" variant="secondary" disabled={pending} onClick={handleTest}>
            Test connection
          </Button>
        )}
        <Button type="button" disabled={pending} onClick={handleSave}>
          {pending ? "Working…" : "Save"}
        </Button>
      </div>
    </>
  );
}
