import { NextResponse, type NextRequest } from "next/server";
import { uploadPunchPhoto } from "@/lib/development/server/punch-list/punch-photo";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 30;

export async function POST(request: NextRequest) {
  try {
    const body = (await request.json()) as Parameters<typeof uploadPunchPhoto>[0];
    return NextResponse.json(await uploadPunchPhoto(body));
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : String(err) }, { status: 400 });
  }
}
