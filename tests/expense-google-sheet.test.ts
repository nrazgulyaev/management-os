import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import Module from "node:module";

const cjs = Module as unknown as { _load: (request: string, ...rest: unknown[]) => unknown };
const load = cjs._load;
cjs._load = (request, ...rest) => (request === "server-only" ? {} : load(request, ...rest));

const realFetch = globalThis.fetch;
afterEach(() => void (globalThis.fetch = realFetch));
const answer = (...responses: (() => Response)[]) => {
  const asked: string[] = [];
  globalThis.fetch = (async (url: URL | string) => {
    asked.push(String(url));
    return responses[asked.length - 1]!();
  }) as typeof fetch;
  return asked;
};
const hop = (to: string) => () => new Response(null, { status: 307, headers: { location: to } });
const csv = (text: string) => () => new Response(text, { headers: { "content-type": "text/csv; charset=utf-8" } });

test("a shared sheet is read through Google's own file host, blank rows kept", async () => {
  const { fetchGoogleSheet } = await import("../src/features/expenses/google-sheet");
  const asked = answer(hop("https://doc-08-sheets.googleusercontent.com/export/x"), csv('Date,Amount\n\n1/2/2026,"1,5 jt"\n,\n'));
  assert.deepEqual(await fetchGoogleSheet("SHEET", "7"), { ok: true, table: [["Date", "Amount"], [""], ["1/2/2026", "1,5 jt"]] });
  assert.equal(asked[0], "https://docs.google.com/spreadsheets/d/SHEET/export?format=csv&gid=7");
});

test("a closed sheet says how to open it, and no other host is ever asked", async () => {
  const { fetchGoogleSheet } = await import("../src/features/expenses/google-sheet");
  for (const to of ["https://accounts.google.com/v3/signin", "http://docs.google.com/x", "https://169.254.169.254/latest", "https://googleusercontent.com.evil.io/x"]) {
    const asked = answer(hop(to));
    const res = await fetchGoogleSheet("SHEET", "0");
    assert.ok(!res.ok && res.error.includes("Anyone with the link"), to);
    assert.equal(asked.length, 1, to);
  }
  answer(() => new Response("<html>", { headers: { "content-type": "text/html" } }));
  assert.ok(!(await fetchGoogleSheet("SHEET", "0")).ok);
});

test("an oversized sheet is refused without being kept", async () => {
  const { fetchGoogleSheet } = await import("../src/features/expenses/google-sheet");
  answer(csv("a,b\n".repeat(1_100_000)));
  const res = await fetchGoogleSheet("SHEET", "0");
  assert.ok(!res.ok && res.error.includes("4 MB"));
});
