import "server-only";

import { aiModel, env, isAiConfigured, isAiDryRun } from "@/lib/env";
import { anthropicModelAcceptsSampling } from "./anthropic-sampling";
import {
  AIProviderError,
  AIProviderUnavailableError,
  type AICompletionRequest,
  type AICompletionResponse,
  type AIProvider,
} from "./types";

/**
 * Anthropic concrete provider.
 *
 * Reuses the same fetch pattern as the existing operations copilot
 * (`src/features/ai/operations-copilot/provider.ts`) so we don't add
 * `@anthropic-ai/sdk` as a dependency. To switch to the official SDK
 * later, replace the body of `complete()` — the surface stays the same.
 */

const ANTHROPIC_URL = "https://api.anthropic.com/v1/messages";
const ANTHROPIC_VERSION = "2023-06-01";
const DEFAULT_TIMEOUT_MS = 20_000;
const DEFAULT_MAX_TOKENS = 1500;

type AnthropicWireContent =
  | { type: "text"; text: string }
  | {
      type: "image";
      source: { type: "base64"; media_type: string; data: string };
    };

interface AnthropicWireMessage {
  role: "user" | "assistant";
  content: string | AnthropicWireContent[];
}

interface AnthropicResponse {
  id?: string;
  model?: string;
  stop_reason?: string;
  content?: Array<{ type: "text"; text: string }>;
  usage?: { input_tokens?: number; output_tokens?: number };
  error?: { message?: string };
}

export class AnthropicProvider implements AIProvider {
  readonly name = "anthropic";
  readonly defaultModel: string;
  /**
   * Stage 10.5.B — per-instance API key override. When set, takes
   * precedence over `env.server.ANTHROPIC_API_KEY`. Used by the
   * per-org provider config + test-connection action.
   */
  private readonly apiKeyOverride: string | undefined;

  constructor(opts?: { apiKey?: string; model?: string } | string) {
    // Backwards-compat: prior signature was `constructor(modelOverride?: string)`.
    if (typeof opts === "string") {
      this.defaultModel = opts;
      this.apiKeyOverride = undefined;
    } else {
      this.defaultModel = opts?.model ?? aiModel();
      this.apiKeyOverride = opts?.apiKey;
    }
  }

  isAvailable(): boolean {
    // AI_DRY_RUN applies to the PLATFORM key only — an org that saved its
    // own key gets live calls (Stage 10.7 Phase 4 #5).
    if (this.apiKeyOverride) return true;
    if (isAiDryRun()) return false;
    return isAiConfigured();
  }

  async complete(req: AICompletionRequest): Promise<AICompletionResponse> {
    const apiKey = this.apiKeyOverride ?? env.server.ANTHROPIC_API_KEY;
    if (!apiKey) {
      throw new AIProviderUnavailableError(
        "ANTHROPIC_API_KEY is not configured.",
      );
    }
    if (!this.apiKeyOverride && isAiDryRun()) {
      throw new AIProviderUnavailableError(
        "AI_DRY_RUN=1 — live AI calls are disabled in this environment.",
      );
    }
    const model = req.model ?? this.defaultModel;
    const maxTokens = req.maxTokens ?? DEFAULT_MAX_TOKENS;
    // Newer Claude models (Opus 4.7+, Sonnet 5+, Fable/Mythos) reject
    // `temperature` with a 400; only legacy models still accept it.
    const temperature = anthropicModelAcceptsSampling(model)
      ? (req.temperature ?? 0.3)
      : undefined;
    const timeoutMs = req.timeoutMs ?? DEFAULT_TIMEOUT_MS;

    const systems = req.messages
      .filter((m) => m.role === "system")
      .map((m) => m.content);
    const conversation: AnthropicWireMessage[] = req.messages
      .filter((m) => m.role !== "system")
      .map((m) => {
        const role = m.role === "assistant" ? "assistant" : "user";
        // Image blocks only allowed on user turns. When present, build a
        // multi-block content array with images first, then the text.
        if (role === "user" && m.images && m.images.length > 0) {
          const blocks: AnthropicWireContent[] = m.images.map((img) => ({
            type: "image",
            source: {
              type: "base64",
              media_type: img.mediaType,
              data: img.base64,
            },
          }));
          if (m.content && m.content.length > 0) {
            blocks.push({ type: "text", text: m.content });
          }
          return { role, content: blocks };
        }
        return { role, content: m.content };
      });

    const payload: Record<string, unknown> = {
      model,
      max_tokens: maxTokens,
      messages: conversation,
    };
    if (temperature !== undefined) payload.temperature = temperature;
    if (systems.length > 0) payload.system = systems.join("\n\n");

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    let res: Response;
    try {
      res = await fetch(ANTHROPIC_URL, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-api-key": apiKey,
          "anthropic-version": ANTHROPIC_VERSION,
        },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });
    } catch (err) {
      throw new AIProviderError(
        this.name,
        err instanceof Error ? err.message : "anthropic fetch failed",
      );
    } finally {
      clearTimeout(timer);
    }

    let body: AnthropicResponse;
    try {
      body = (await res.json()) as AnthropicResponse;
    } catch {
      throw new AIProviderError(
        this.name,
        `Could not parse Anthropic response (HTTP ${res.status}).`,
        res.status,
      );
    }

    if (!res.ok || body.error) {
      throw new AIProviderError(
        this.name,
        body.error?.message ?? `Anthropic returned HTTP ${res.status}.`,
        res.status,
      );
    }

    const text = (body.content ?? [])
      .filter((p) => p.type === "text")
      .map((p) => p.text)
      .join("\n");

    return {
      content: text,
      usage: {
        promptTokens: body.usage?.input_tokens ?? 0,
        completionTokens: body.usage?.output_tokens ?? 0,
        totalTokens:
          (body.usage?.input_tokens ?? 0) + (body.usage?.output_tokens ?? 0),
      },
      model: body.model ?? model,
      finishReason: body.stop_reason ?? "unknown",
    };
  }
}
