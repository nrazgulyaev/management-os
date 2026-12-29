import "server-only";
import Papa from "papaparse";
import { SHEET_LIMITS } from "./sheet-pure";

const MAX_BYTES = 4 * 1024 * 1024;
const CLOSED = "Google does not let us open this sheet. In the sheet press Share, set General access to “Anyone with the link”, then try again. Or download it as a file and choose the file here.";

type Read = { ok: true; table: string[][] } | { ok: false; error: string };

/** Google answers an export with one hop to its own file host; anything else is a sign-in page. */
const isGoogleFileHost = (u: URL) => u.protocol === "https:" && (u.hostname === "docs.google.com" || u.hostname.endsWith(".googleusercontent.com"));

/** One tab of a sheet that is open to anyone with the link. `sheetId` and `gid` come from parseSheetLink. */
export async function fetchGoogleSheet(sheetId: string, gid: string): Promise<Read> {
  let url = new URL(`https://docs.google.com/spreadsheets/d/${sheetId}/export?format=csv&gid=${gid}`);
  try {
    for (let hop = 0; hop < 4; hop++) {
      const res = await fetch(url, { redirect: "manual", cache: "no-store", signal: AbortSignal.timeout(15_000) });
      const next = res.headers.get("location");
      if (res.status >= 300 && res.status < 400 && next) {
        url = new URL(next, url);
        if (!isGoogleFileHost(url)) return { ok: false, error: CLOSED };
        continue;
      }
      if (res.status === 401 || res.status === 403) return { ok: false, error: CLOSED };
      if (res.status === 404 || res.status === 410) return { ok: false, error: "Google has no such sheet. Check the link." };
      if (res.status === 400) return { ok: false, error: "This tab is no longer in the sheet. Open the right tab and copy the link again." };
      if (!res.ok) return { ok: false, error: "Google did not return the sheet. Try again in a minute." };
      if (!(res.headers.get("content-type") ?? "").includes("text/csv")) return { ok: false, error: CLOSED };
      const text = await readLimited(res);
      return text === null ? { ok: false, error: "The sheet is larger than 4 MB. Keep one year per tab." } : tableFromCsv(text);
    }
  } catch {
    return { ok: false, error: "Google did not answer. Try again in a minute." };
  }
  return { ok: false, error: CLOSED };
}

async function readLimited(res: Response): Promise<string | null> {
  const reader = res.body?.getReader();
  if (!reader) return "";
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return Buffer.concat(parts).toString("utf8");
    size += value.byteLength;
    if (size > MAX_BYTES) {
      await reader.cancel();
      return null;
    }
    parts.push(value);
  }
}

function tableFromCsv(text: string): Read {
  // Empty rows stay, so row numbers match the ones in the sheet.
  const table = Papa.parse<string[]>(text, { delimiter: "," }).data.map((r) => r.map((c) => String(c).slice(0, SHEET_LIMITS.cell)).slice(0, SHEET_LIMITS.columns));
  while (table.length && !table[table.length - 1]!.some((c) => c.trim())) table.pop();
  if (table.length < 2) return { ok: false, error: "This tab has no rows." };
  if (table.length > SHEET_LIMITS.rows) return { ok: false, error: `This tab has more than ${SHEET_LIMITS.rows} rows. Keep one year per tab.` };
  return { ok: true, table };
}
