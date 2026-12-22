import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";

// Next.js refuses a "use server" file that exports anything but async functions,
// and only when a page that uses it is opened: the build stays green and the page
// answers 500.
test('"use server" files export no constants', () => {
  const bad: string[] = [];
  for (const f of readdirSync("src", { recursive: true }).map(String)) {
    if (!/\.tsx?$/.test(f)) continue;
    const text = readFileSync(path.join("src", f), "utf8");
    if (!/^\s*(\/\*[\s\S]*?\*\/\s*|\/\/[^\n]*\n\s*)*["']use server["']/.test(text)) continue;
    const names = [...text.matchAll(/^export \{([^}]*)\}/gm)].flatMap((m) => m[1].split(",").map((s) => s.trim())).filter((n) => n && !n.startsWith("type "));
    for (const n of names) if (/^[A-Z][A-Z0-9_]*$/.test(n)) bad.push(`${f}: ${n}`);
    for (const m of text.matchAll(/^export (?:const|let|class|enum) (\w+)(?::[^=]+)? = (?!async\b|\w+Action;|cache\()/gm)) bad.push(`${f}: ${m[1]}`);
  }
  assert.deepEqual(bad, []);
});
