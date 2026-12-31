import { NextResponse, type NextRequest } from "next/server";
import { demoRequestSchema } from "@/lib/os-site/demo-request-schema";
import { preferredTimeText } from "@/lib/os-site/demo-times";
import { insertDemoRequest } from "@/lib/os-site/demo-requests";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/os/demo-request — public "Book a demo" / contact form on
 * os.arconique.com. Anonymous by design; protected by validation, a
 * honeypot field and a per-IP rate limit. Writes a platform-level lead
 * (no tenant data). Accepts JSON or a classic form post.
 */

const LIMIT = 5;
const WINDOW_MS = 10 * 60_000;
const buckets = new Map<string, { count: number; start: number }>();

function ipOf(req: NextRequest): string {
  const fwd = req.headers.get("x-forwarded-for") ?? "";
  return fwd.split(",")[0]?.trim() || req.headers.get("x-real-ip") || "unknown";
}

function limited(ip: string): boolean {
  const now = Date.now();
  const b = buckets.get(ip);
  if (!b || now - b.start > WINDOW_MS) {
    buckets.set(ip, { count: 1, start: now });
    return false;
  }
  b.count += 1;
  return b.count > LIMIT;
}

export async function POST(req: NextRequest) {
  const isForm = (req.headers.get("content-type") ?? "").includes("form");
  let raw: Record<string, unknown>;
  try {
    raw = isForm
      ? Object.fromEntries((await req.formData()).entries())
      : ((await req.json()) as Record<string, unknown>);
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid request" }, { status: 400 });
  }

  // Empty optional selects arrive as "" from forms.
  for (const k of Object.keys(raw)) if (raw[k] === "") delete raw[k];
  // Honeypot filled → pretend success, store nothing (don't tip off bots).
  if (raw.website) return NextResponse.json({ ok: true });

  // The demo form asks for a day and hours; the request keeps them as one line.
  raw.preferredTime ??= preferredTimeText(raw.demoDay, raw.demoSlot);

  const parsed = demoRequestSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json(
      { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid request" },
      { status: 400 },
    );
  }
  if (limited(ipOf(req))) {
    return NextResponse.json(
      { ok: false, error: "Too many requests — please try again in a few minutes." },
      { status: 429 },
    );
  }

  try {
    const saved = await insertDemoRequest(parsed.data);
    if (!saved) {
      return NextResponse.json({ ok: false, error: "Service unavailable" }, { status: 503 });
    }
  } catch (err) {
    console.error("[os/demo-request] insert failed", err);
    return NextResponse.json(
      { ok: false, error: "Something went wrong. Please email us instead." },
      { status: 500 },
    );
  }

  if (isForm) {
    const back = new URL(parsed.data.kind === "contact" ? "/contact" : "/demo", req.url);
    back.searchParams.set("sent", "1");
    return NextResponse.redirect(back, { status: 303 });
  }
  return NextResponse.json({ ok: true });
}
