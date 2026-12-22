// Every page.tsx under src/app as a URL pattern.
import { readdirSync } from "node:fs";
import path from "node:path";
import { ROOT } from "./env.mjs";

export function listRoutes() {
  const app = path.join(ROOT, "src/app");
  const out = [];
  const visit = (dir, segs) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      if (e.isDirectory()) {
        if (e.name.startsWith("_") || e.name.startsWith("@")) continue;
        visit(path.join(dir, e.name), e.name.startsWith("(") ? segs : [...segs, e.name]);
      } else if (e.name === "page.tsx") {
        const pattern = "/" + segs.join("/");
        out.push({ pattern, file: path.relative(ROOT, path.join(dir, e.name)), params: segs.filter((s) => s.startsWith("[")) });
      }
    }
  };
  visit(app, []);
  return out.sort((a, b) => a.pattern.localeCompare(b.pattern));
}

export const patternRegex = (pattern) =>
  new RegExp("^" + pattern.split("/").map((s) => (s.startsWith("[") ? "([^/]+)" : s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))).join("/") + "$");
