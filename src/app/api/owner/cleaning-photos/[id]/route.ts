import { NextResponse } from "next/server";
import { getCurrentOwnerContext } from "@/features/owner-portal/owner-context";
import { ownerCleaningPhotoPath } from "@/features/operations/owner-photos";
import { createSignedDownloadUrl } from "@/features/attachments/storage";

export const dynamic = "force-dynamic";

/** Every view asks again whether the photo is still shared and the villa still theirs. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const owner = await getCurrentOwnerContext();
  const path = owner ? await ownerCleaningPhotoPath(owner.ownerId, id) : null;
  const signed = path ? await createSignedDownloadUrl(path, 60) : null;
  if (!signed) return new NextResponse("Not found", { status: 404 });
  return NextResponse.redirect(signed.url, { status: 302, headers: { "cache-control": "private, no-store" } });
}
