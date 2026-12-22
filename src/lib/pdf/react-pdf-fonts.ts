import { Font } from "@react-pdf/renderer";
import { hasUnicodeFonts, unicodeFontPath } from "./unicode-font";

const FAMILY = "ArcUnicode";
const BOLD_FAMILY = "ArcUnicodeBold";
let registered = false;

/**
 * `fontFamily` value for a react-pdf style: the built-in face first (Latin text
 * renders exactly as before), Liberation Sans for the glyphs it lacks. Bold is
 * its own family: a "Helvetica-Bold" style carries no fontWeight to pick it by.
 */
export function withUnicodeFallback(
  base: "Helvetica" | "Helvetica-Bold" | "Times-Roman",
  text?: string,
): string[] {
  if (!hasUnicodeFonts()) return [base];
  if (!registered) {
    for (const [family, upright, italic] of [
      [FAMILY, "Regular", "Italic"],
      [BOLD_FAMILY, "Bold", "BoldItalic"],
    ] as const) {
      Font.register({
        family,
        fonts: [
          { src: unicodeFontPath(upright) },
          { src: unicodeFontPath("Bold"), fontWeight: "bold" },
          { src: unicodeFontPath(italic), fontStyle: "italic" },
          { src: unicodeFontPath("BoldItalic"), fontStyle: "italic", fontWeight: "bold" },
        ],
      });
    }
    registered = true;
  }
  const fallback = base === "Helvetica-Bold" ? BOLD_FAMILY : FAMILY;
  // A non-Latin string is set in one face throughout: switching faces inside a
  // word makes react-pdf break there and insert a stray hyphen.
  return text && /[^\u0000-\u024f\u2010-\u2027]/.test(text) ? [fallback] : [base, fallback];
}

/**
 * Break long names between words, or after a hyphen already in the name, without
 * inserting one (the empty string is react-pdf's "no hyphen here" marker).
 */
export const keepWordsWhole = (word: string): string[] =>
  word.split(/(?<=-)/).flatMap((part) => [part, ""]);
