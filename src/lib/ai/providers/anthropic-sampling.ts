/**
 * Which Claude models still accept the sampling parameters
 * (`temperature`, `top_p`, `top_k`) on the Messages API.
 *
 * Pure module (no `server-only`) so it can be unit-tested.
 *
 * Rule (Anthropic API, `anthropic-version: 2023-06-01`):
 *   - Opus 4.7 / 4.8 / 5 / 5.5, Sonnet 5, Fable / Mythos: sampling
 *     parameters are REMOVED — sending `temperature` returns a 400
 *     ("`temperature` is deprecated for this model.").
 *   - Sonnet 5.5 / Haiku 5.5: non-default values return a 400.
 *   - Opus 4.6, Sonnet 4.6, Haiku 4.5 and older models: still allowed.
 *
 * New models will keep rejecting them, so this is an ALLOWLIST of the
 * legacy models: anything not matched here gets no sampling params.
 */
const LEGACY_SAMPLING_MODELS: readonly RegExp[] = [
  // Claude 2.x / Instant / 3.x / 3.5 / 3.7 (every id starts with claude-2, claude-instant, claude-3)
  /^claude-(?:2|instant|3)(?:[-.]|$)/,
  // Opus / Sonnet 4.0–4.6 (bare `claude-opus-4`, `-4-1`, `-4-5`, `-4-6`, optional date suffix)
  /^claude-(?:opus|sonnet)-4(?:-[0-6])?(?:-\d{8})?$/,
  // Haiku 4.5 (optional date suffix)
  /^claude-haiku-4-5(?:-\d{8})?$/,
];

export function anthropicModelAcceptsSampling(model: string): boolean {
  const id = model.trim().toLowerCase();
  return LEGACY_SAMPLING_MODELS.some((re) => re.test(id));
}
