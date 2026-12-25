import * as React from "react";
import { planTileMap, TILE, type MapPoint } from "@/features/villas/tile-map-pure";

const HEIGHT = 340;

/** A still map with pins. The caller draws a pin from everything that stands in one place. */
export function TileMap<T>({ points, label, pin }: { points: Array<MapPoint<T>>; label: string; pin: (items: T[]) => React.ReactNode }) {
  const plan = planTileMap(points, { width: 230, height: HEIGHT - 120 }, { width: 1200, height: HEIGHT });
  if (!plan) return null;
  const at = (x: number, y: number): React.CSSProperties => ({ left: `calc(50% + ${x}px)`, top: HEIGHT / 2 + y });
  return (
    <div role="group" aria-label={label} className="tile-map" style={{ height: HEIGHT }}>
      {plan.tiles.map((t) => (
        // Map pictures come ready in one size; the image service has nothing to add.
        // eslint-disable-next-line @next/next/no-img-element
        <img key={t.key} src={t.url} alt="" width={TILE} height={TILE} loading="lazy" decoding="async" referrerPolicy="strict-origin-when-cross-origin" draggable={false} style={at(t.x, t.y)} />
      ))}
      {plan.pins.map((p) => (
        <div key={`${p.x}:${p.y}`} className="tile-map-pin" style={at(p.x, p.y)}>
          {pin(p.items)}
        </div>
      ))}
      <a className="tile-map-credit" href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">
        © OpenStreetMap contributors
      </a>
    </div>
  );
}
