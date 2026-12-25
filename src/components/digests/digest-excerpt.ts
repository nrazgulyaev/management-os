const PREVIEW_LENGTH = 200;

/** First lines of a digest as plain text: markdown signs removed, a cut preview ends on a whole word. */
export function digestExcerpt(markdown: string): string {
  const text = markdown
    .replace(/^#{1,6}\s.*$/gm, " ")
    .replace(/\[([^\]]*)\]\([^)]*\)?/g, "$1")
    .replace(/^\s*(?:[-*+>]|\d+\.)\s+/gm, "")
    .replace(/[*_`|]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return markdown.length < PREVIEW_LENGTH ? text : `${text.replace(/\s+\S*$/, "")}…`;
}
