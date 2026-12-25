import "server-only";

import { cookies } from "next/headers";
import { FIELD_LANG_COOKIE, fieldLang, type FieldLang } from "./i18n";

/** The language this phone chose. */
export async function readFieldLang(): Promise<FieldLang> {
  return fieldLang((await cookies()).get(FIELD_LANG_COOKIE)?.value);
}
