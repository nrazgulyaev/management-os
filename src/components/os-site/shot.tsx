/**
 * Real product screens for the website. Server components, no client JS.
 * The picture list with sizes and descriptions is in ./screens.
 */
import Image from "next/image";
import { SCREENS, type ScreenName } from "./screens";

const src = (name: ScreenName) => `/os/screens/${name}.webp`;

/** A piece of a real page. `ratio` (width / height) cuts it from the top, to line up neighbours. */
export function Shot({
  name,
  ratio,
  sizes = "(min-width: 1024px) 600px, 92vw",
  className,
  priority = false,
}: {
  name: ScreenName;
  ratio?: number;
  sizes?: string;
  className?: string;
  priority?: boolean;
}) {
  const s = SCREENS[name];
  return (
    <div className={`osx-shot${className ? ` ${className}` : ""}`} style={{ aspectRatio: ratio ?? s.w / s.h }}>
      <Image src={src(name)} alt={s.alt} width={s.w} height={s.h} sizes={sizes} priority={priority} />
    </div>
  );
}

/** A real phone screen in a thin phone frame. */
export function PhoneShot({ name, width = 280, priority = false }: { name: ScreenName; width?: number; priority?: boolean }) {
  const s = SCREENS[name];
  return (
    <div className="osx-phone-shot" style={{ width }}>
      <Image src={src(name)} alt={s.alt} width={s.w} height={s.h} sizes={`${width}px`} priority={priority} />
    </div>
  );
}
