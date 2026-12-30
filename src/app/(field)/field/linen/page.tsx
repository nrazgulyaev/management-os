import { LinenDesk } from "@/components/operations/linen-desk";
import { loadView } from "@/components/operations/linen-view";
import { getCurrentUserContext, hasPermission } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { fieldWords } from "@/features/field/i18n";
import { readFieldLang } from "@/features/field/lang";
import { loadLinen } from "@/features/operations/linen";

export const metadata = { title: "Laundry · Field" };
export const dynamic = "force-dynamic";

/** Everybody counts dirty linen; the senior cleaner sends it and counts what comes back. */
export default async function FieldLinenPage() {
  const [lang, ctx, linen] = await Promise.all([readFieldLang(), getCurrentUserContext(), requireOrgId().then(loadLinen)]);
  return (
    <div className="flex flex-col gap-5">
      <header className="fl-hello">
        <h1>{fieldWords(lang).linen}</h1>
      </header>
      <LinenDesk lang={lang} dirty={linen.dirty} away={linen.away.map((l) => loadView(l, lang))} laundry={linen.laundry} canSend={hasPermission(ctx, "operations.assign")} />
    </div>
  );
}
