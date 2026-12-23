import Image from "next/image";

/** Uploaded photos are resized by us; a link to any other host is shown as it is. */
const OURS = /^https:\/\/[a-z0-9-]+\.supabase\.co\/storage\/v1\/object\/public\//;

/** Fills its parent, which sets the shape. */
export function Photo({ url, alt, sizes, priority = false }: { url: string; alt: string; sizes: string; priority?: boolean }) {
  return OURS.test(url) ? (
    <Image src={url} alt={alt} fill sizes={sizes} priority={priority} className="object-cover" />
  ) : (
    // eslint-disable-next-line @next/next/no-img-element -- host not known to the image service
    <img src={url} alt={alt} loading={priority ? "eager" : "lazy"} decoding="async" className="absolute inset-0 h-full w-full object-cover" />
  );
}
