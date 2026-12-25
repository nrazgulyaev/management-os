"use client";

import { useRouter } from "next/navigation";
import { FIELD_LANG_COOKIE, type FieldLang } from "@/features/field/i18n";

/** Indonesian or English, kept on this phone. */
export function LangSwitch({ lang }: { lang: FieldLang }) {
  const router = useRouter();
  const set = (to: FieldLang) => {
    document.cookie = `${FIELD_LANG_COOKIE}=${to}; path=/; max-age=31536000; samesite=lax`;
    router.refresh();
  };
  return (
    <div className="fl-lang" role="group" aria-label="Bahasa / Language">
      <button type="button" aria-pressed={lang === "id"} onClick={() => set("id")}>
        ID
      </button>
      <button type="button" aria-pressed={lang === "en"} onClick={() => set("en")}>
        EN
      </button>
    </div>
  );
}
