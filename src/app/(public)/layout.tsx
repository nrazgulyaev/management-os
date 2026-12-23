import { PublicHeader } from "@/components/layout/public-header";
import { PublicFooter } from "@/components/layout/public-footer";
import { MotionLayerLazy } from "@/components/motion-layer-lazy";
import { MarketingFrame } from "@/components/layout/marketing-frame";

export default function PublicLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <MarketingFrame
      header={<PublicHeader />}
      footer={
        <>
          <PublicFooter />
          {/* Scroll-reveal / parallax / count-up engine — scoped to the public
              marketing surfaces (moved out of the global root layout so it no
              longer taxes dashboard renders). Lazy-loaded (ssr:false) so it
              doesn't block first paint. */}
          <MotionLayerLazy />
        </>
      }
    >
      {children}
    </MarketingFrame>
  );
}
