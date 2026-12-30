import Link from "next/link";
import { ChevronLeft } from "lucide-react";
import { ReportForm } from "@/components/field/report-form";
import { fieldWords } from "@/features/field/i18n";
import { readFieldLang } from "@/features/field/lang";
import { listVillas } from "@/features/villas/services";

export const metadata = { title: "Report a problem — Field" };
export const dynamic = "force-dynamic";

export default async function FieldReportPage({ searchParams }: { searchParams: Promise<{ villaId?: string; taskId?: string }> }) {
  const [sp, lang, villas] = await Promise.all([searchParams, readFieldLang(), listVillas()]);
  return (
    <div className="fl-task">
      <Link href="/field" className="fl-back">
        <ChevronLeft aria-hidden />
        {fieldWords(lang).today}
      </Link>
      <ReportForm lang={lang} villas={villas.map((v) => ({ id: v.id, code: v.unitCode }))} villaId={villas.find((v) => v.id === sp.villaId)?.id} taskId={sp.taskId} />
    </div>
  );
}
