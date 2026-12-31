import { NextResponse, type NextRequest } from "next/server";
import { baliDate } from "@/features/availability/villa-availability";
import { siteText } from "@/features/booking-site/i18n";
import { siteBrand } from "@/features/booking-site/page-helpers";
import { widgetConfig } from "@/features/booking-site/pure";
import { getPublicSite } from "@/features/booking-site/services";

export const dynamic = "force-dynamic";

/**
 * What public/book/widget.js needs to draw itself on a company's own website.
 * Only what the booking site already shows to everyone. Unknown and switched-off
 * sites answer the same. `?preview=1` lets the company's manager see the widget
 * before the site is on.
 */
export async function GET(req: NextRequest, { params }: { params: Promise<{ site: string }> }) {
  const preview = req.nextUrl.searchParams.get("preview") === "1";
  const site = await getPublicSite((await params).site);
  const headers = {
    "Access-Control-Allow-Origin": "*",
    "Cache-Control": preview || site?.preview ? "private, no-store" : "public, max-age=60, s-maxage=60",
  };
  if (!site || (site.preview && !preview)) return NextResponse.json({ on: false }, { headers });
  const brand = await siteBrand(site);
  return NextResponse.json(
    { on: true, ...widgetConfig(site, brand.isCustom ? brand.accentHex : null, baliDate()), text: { en: siteText("en").widget, ru: siteText("ru").widget, id: siteText("id").widget } },
    { headers },
  );
}
