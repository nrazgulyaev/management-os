import Image from "next/image";
import { OUR_PHOTO } from "@/features/booking-site/pure";

/** Fills its parent, which sets the shape. Our own photos are resized; a link to any other host is shown as it is. */
export function Photo({ url, alt, sizes, priority = false }: { url: string; alt: string; sizes: string; priority?: boolean }) {
  return OUR_PHOTO.test(url) ? (
    <Image src={url} alt={alt} fill sizes={sizes} priority={priority} className="object-cover" />
  ) : (
    // eslint-disable-next-line @next/next/no-img-element -- host not known to the image service
    <img src={url} alt={alt} loading={priority ? "eager" : "lazy"} decoding="async" className="absolute inset-0 h-full w-full object-cover" />
  );
}
