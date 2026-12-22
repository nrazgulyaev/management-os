import fs from "node:fs";
import path from "node:path";

/**
 * Fallback font for PDF text the built-in Helvetica/Times cannot draw
 * (Cyrillic, Greek, extended Latin). Liberation Sans ships with pdfjs-dist
 * (SIL OFL); next.config.mjs traces the files into the server bundle.
 * CJK is not covered.
 */
const DIR = path.join(process.cwd(), "node_modules", "pdfjs-dist", "standard_fonts");

export const unicodeFontPath = (variant: "Regular" | "Bold" | "Italic" | "BoldItalic") =>
  path.join(DIR, `LiberationSans-${variant}.ttf`);

export const hasUnicodeFonts = () =>
  (["Regular", "Bold", "Italic", "BoldItalic"] as const).every((v) => fs.existsSync(unicodeFontPath(v)));
