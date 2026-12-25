import type { LatLng } from "./geo";

/** Where map pictures and pins go on a fixed map. Pure Web Mercator, no library and no key. */

export const TILE = 256;

/** For pages anyone can open: within about 300 m of the villa, always the same place. */
export function roughly(c: LatLng): LatLng {
  const step = (v: number) => Math.round(v * 200) / 200;
  return { lat: step(c.lat), lng: step(c.lng) };
}

const MAX_ZOOM = 16;
/** Pins closer than this cover each other, so they become one. */
const PIN = 46;

export interface MapPoint<T> {
  at: LatLng;
  item: T;
}
export interface TileMapPlan<T> {
  zoom: number;
  /** Offsets in pixels from the centre of the map. */
  tiles: Array<{ key: string; url: string; x: number; y: number }>;
  pins: Array<{ x: number; y: number; items: T[] }>;
}

function project(c: LatLng, zoom: number) {
  const size = TILE * 2 ** zoom;
  const sin = Math.sin((c.lat * Math.PI) / 180);
  return { x: ((c.lng + 180) / 360) * size, y: (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * size };
}

/**
 * Every point fits into `fit` (the narrowest screen); map pictures cover `cover`
 * (the widest), so one plan serves a phone and a desktop.
 */
export function planTileMap<T>(points: Array<MapPoint<T>>, fit: { width: number; height: number }, cover: { width: number; height: number }): TileMapPlan<T> | null {
  if (points.length === 0) return null;
  let zoom = MAX_ZOOM;
  let spots = points.map((p) => project(p.at, zoom));
  const box = () => {
    const xs = spots.map((s) => s.x);
    const ys = spots.map((s) => s.y);
    return { x1: Math.min(...xs), x2: Math.max(...xs), y1: Math.min(...ys), y2: Math.max(...ys) };
  };
  let b = box();
  while (zoom > 1 && (b.x2 - b.x1 > fit.width || b.y2 - b.y1 > fit.height)) {
    zoom--;
    spots = points.map((p) => project(p.at, zoom));
    b = box();
  }
  const cx = Math.round((b.x1 + b.x2) / 2);
  const cy = Math.round((b.y1 + b.y2) / 2);

  const tiles: TileMapPlan<T>["tiles"] = [];
  const count = 2 ** zoom;
  for (let ty = Math.floor((cy - cover.height / 2) / TILE); ty * TILE < cy + cover.height / 2; ty++) {
    if (ty < 0 || ty >= count) continue;
    for (let tx = Math.floor((cx - cover.width / 2) / TILE); tx * TILE < cx + cover.width / 2; tx++) {
      const wrapped = ((tx % count) + count) % count;
      tiles.push({ key: `${tx}:${ty}`, url: `https://tile.openstreetmap.org/${zoom}/${wrapped}/${ty}.png`, x: tx * TILE - cx, y: ty * TILE - cy });
    }
  }

  const pins: TileMapPlan<T>["pins"] = [];
  spots.forEach((s, i) => {
    const x = Math.round(s.x - cx);
    const y = Math.round(s.y - cy);
    const near = pins.find((p) => Math.hypot(p.x - x, p.y - y) < PIN);
    if (near) near.items.push(points[i].item);
    else pins.push({ x, y, items: [points[i].item] });
  });
  return { zoom, tiles, pins };
}
