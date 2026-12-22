import * as React from "react";
import { Image, Text, View } from "@react-pdf/renderer";
import { footerLines, type OrgBrand } from "./branding-pure";
import { keepWordsWhole, withUnicodeFallback } from "@/lib/pdf/react-pdf-fonts";

/**
 * White-label header/footer blocks for @react-pdf documents. Render nothing when
 * the org has no custom branding, so default PDFs stay byte-for-byte as before.
 * react-pdf can only embed PNG/JPEG; a WebP logo falls back to the display name.
 */
const canEmbed = (b: OrgBrand) =>
  !!b.logoUrl && (b.logoMime === "image/png" || b.logoMime === "image/jpeg");

export function PdfBrandHeader({ brand }: { brand?: OrgBrand | null }) {
  if (!brand || !brand.isCustom) return null;
  return (
    <View style={{ marginBottom: 14, flexDirection: "row", alignItems: "center" }}>
      {canEmbed(brand) ? (
        // eslint-disable-next-line jsx-a11y/alt-text -- react-pdf Image has no alt prop
        <Image src={brand.logoUrl as string} style={{ height: 30, maxWidth: 150, objectFit: "contain", marginRight: 8 }} />
      ) : null}
      <Text
        hyphenationCallback={keepWordsWhole}
        style={{
          fontSize: 14,
          fontWeight: "bold",
          fontFamily: withUnicodeFallback("Helvetica", brand.displayName),
          color: brand.accentHex ?? "#1f1d1a",
          flex: 1,
        }}
      >
        {brand.displayName}
      </Text>
    </View>
  );
}

export function PdfBrandFooter({ brand }: { brand?: OrgBrand | null }) {
  if (!brand || !brand.isCustom) return null;
  return (
    <View style={{ marginTop: 6 }} fixed>
      {footerLines(brand).map((l) => (
        <Text key={l} style={{ fontSize: 7, color: "#7a716a", fontFamily: withUnicodeFallback("Helvetica") }}>
          {l}
        </Text>
      ))}
    </View>
  );
}
