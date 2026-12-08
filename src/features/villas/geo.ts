/**
 * Villa location helpers (Stage 10.7 #6 — maps). PURE, no API key needed:
 * coordinates are pasted by staff (plain "lat, lng" or a Google Maps link)
 * and stored in villas.coordinates (jsonb, shape `{ lat, lng, source? }` —
 * the same shape the field app's <GeoCheckIn> reads). Maps are rendered with
 * the key-free OpenStreetMap embed; "Open in Google Maps" / directions are
 * plain links.
 */

export interface LatLng {
  lat: number;
  lng: number;
}

function valid(lat: number, lng: number): boolean {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180 &&
    !(lat === 0 && lng === 0)
  );
}

const round6 = (n: number) => Math.round(n * 1e6) / 1e6;

/**
 * Accepts "-8.6500, 115.1300", "-8.65 115.13", or a Google Maps URL
 * containing "@lat,lng", "q=lat,lng", "ll=lat,lng" or "!3dLAT!4dLNG".
 * Returns null for empty input, "invalid" when it cannot be read.
 */
export function parseCoordinates(input: string | null | undefined): LatLng | null | "invalid" {
  const s = (input ?? "").trim();
  if (s === "") return null;
  const num = "(-?\\d{1,3}(?:\\.\\d+)?)";
  const patterns = [
    new RegExp(`!3d${num}!4d${num}`),
    new RegExp(`@${num},${num}`),
    new RegExp(`[?&](?:q|ll|query|destination)=${num}(?:,|%2C)\\s*${num}`, "i"),
    new RegExp(`^${num}\\s*[,;\\s]\\s*${num}$`),
  ];
  for (const re of patterns) {
    const m = s.match(re);
    if (m) {
      const lat = Number(m[1]);
      const lng = Number(m[2]);
      if (valid(lat, lng)) return { lat: round6(lat), lng: round6(lng) };
      return "invalid";
    }
  }
  return "invalid";
}

/** Reads the stored jsonb defensively. */
export function readCoordinates(raw: unknown): LatLng | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const lat = Number(r.lat);
  const lng = Number(r.lng);
  return valid(lat, lng) ? { lat, lng } : null;
}

export function formatCoordinates(c: LatLng | null): string {
  return c ? `${c.lat.toFixed(6)}, ${c.lng.toFixed(6)}` : "";
}

/** Key-free OpenStreetMap embed centred on the point, with a marker. */
export function osmEmbedUrl(c: LatLng, span = 0.006): string {
  const bbox = [c.lng - span, c.lat - span, c.lng + span, c.lat + span]
    .map((n) => n.toFixed(6))
    .join(",");
  return `https://www.openstreetmap.org/export/embed.html?bbox=${encodeURIComponent(bbox)}&layer=mapnik&marker=${c.lat.toFixed(6)},${c.lng.toFixed(6)}`;
}

export function googleMapsUrl(c: LatLng): string {
  return `https://www.google.com/maps/search/?api=1&query=${c.lat.toFixed(6)},${c.lng.toFixed(6)}`;
}

export function googleDirectionsUrl(c: LatLng): string {
  return `https://www.google.com/maps/dir/?api=1&destination=${c.lat.toFixed(6)},${c.lng.toFixed(6)}`;
}
