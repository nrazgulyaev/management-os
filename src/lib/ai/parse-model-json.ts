/**
 * Parse a JSON object out of a model response.
 *
 * Claude frequently wraps JSON in a markdown fence (```json … ```) or adds a
 * sentence before/after it even when the prompt asks for bare JSON. Readers
 * that did `JSON.parse(providerResp.content)` failed on every such reply —
 * once the Dev OS jobs were scheduled (PLAT-1) the construction supervisor
 * spent tokens and failed on all 10 reports of its first run with
 * `Unexpected token '`', "```json…"`.
 *
 * Order: bare JSON → fenced block → outermost {...} / [...] span. Throws the
 * original SyntaxError when nothing parses, so callers' existing
 * try/catch + "parse:" error paths keep working.
 */
export function parseModelJson(content: string): unknown {
  const text = content.trim();
  try {
    return JSON.parse(text);
  } catch (firstError) {
    const fenced = /```(?:json|JSON)?\s*([\s\S]*?)```/.exec(text);
    if (fenced?.[1]) {
      try {
        return JSON.parse(fenced[1].trim());
      } catch {
        /* fall through */
      }
    }
    for (const [open, close] of [["{", "}"], ["[", "]"]] as const) {
      const start = text.indexOf(open);
      const end = text.lastIndexOf(close);
      if (start !== -1 && end > start) {
        try {
          return JSON.parse(text.slice(start, end + 1));
        } catch {
          /* try the next shape */
        }
      }
    }
    throw firstError;
  }
}
