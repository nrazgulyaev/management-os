import "server-only";

/**
 * The document number read from a desk ID scan (guest_id_documents). It is
 * stored encrypted, with the last four characters apart for display.
 */

import { and, eq, sql } from "drizzle-orm";
import { rowsOf, type requireDb } from "@/lib/db/client";
import { guestIdDocuments } from "@/lib/db/schema/guest-stays";
import { decryptFromStorage, encryptForStorage } from "@/features/security-baseline/crypto";

type Db = ReturnType<typeof requireDb>;

/** Column values for a number. The plaintext column is always emptied. */
export function sealDocumentNumber(raw: string | null | undefined) {
  const number = (raw ?? "").replace(/\s+/g, "");
  return {
    documentNumber: null,
    documentNumberEncrypted: number ? encryptForStorage(number).ciphertext : null,
    // A number this short would be shown whole.
    documentNumberLast4: number.length >= 6 ? number.slice(-4) : null,
  };
}

/** The full number. Reads rows the nightly job has not sealed yet. Throws if it cannot be decrypted. */
export function openDocumentNumber(row: { documentNumber: string | null; documentNumberEncrypted: string | null }): string {
  if (row.documentNumberEncrypted) return decryptFromStorage(row.documentNumberEncrypted);
  return row.documentNumber?.replace(/\s+/g, "") ?? "";
}

/**
 * Encrypts the numbers one company still has in plaintext, and removes the copy
 * the scan reader kept in `raw`. Runs inside the app so that the key is the one
 * the app reads with. Idempotent. Returns how many rows it changed.
 */
export async function sealPlaintextDocumentNumbers(db: Db, organizationId: string): Promise<number> {
  const rows = rowsOf<{ id: string; number: string | null }>(
    await db.execute(sql`
      select d.id::text as id, d.document_number as number
        from guest_id_documents d
        join bookings b on b.id = d.booking_id
       where b.organization_id = ${organizationId}
         and (d.document_number is not null
              or jsonb_exists(d.raw, 'documentNumber')
              or jsonb_exists(d.raw, 'content')
              or d.raw->>'error' like '%JSON%')`),
  );
  let sealed = 0;
  for (const row of rows) {
    const done = await db
      .update(guestIdDocuments)
      .set({
        ...(row.number === null ? {} : sealDocumentNumber(row.number)),
        // Older failed reads kept the model's answer, or a piece of it in the parser's error.
        raw: sql`case when ${guestIdDocuments.raw}->>'error' like '%JSON%'
                      then jsonb_build_object('error', 'parse_failed')
                      else ${guestIdDocuments.raw} - 'documentNumber' - 'content' end`,
        updatedAt: new Date(),
      })
      // A scan taken again in the meantime wins.
      .where(and(eq(guestIdDocuments.id, row.id), sql`${guestIdDocuments.documentNumber} is not distinct from ${row.number}`))
      .returning({ id: guestIdDocuments.id });
    sealed += done.length;
  }
  return sealed;
}
