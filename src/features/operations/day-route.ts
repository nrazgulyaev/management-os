import { googleDirectionsUrl, type LatLng } from "@/features/villas/geo";

/** The villas of a worker's day, in the order of the tasks. Pure. */

export interface RouteTask {
  id: string;
  title: string;
  villaId: string | null;
  villaCode: string | null;
  coordinates?: LatLng | null;
}
export interface Stop<T extends RouteTask> {
  n: number;
  at: LatLng;
  villaCode: string | null;
  tasks: T[];
}

/** One stop per villa. Tasks without a place on the map come back separately, so nobody misses them. */
export function dayRoute<T extends RouteTask>(tasks: T[]): { stops: Array<Stop<T>>; unplaced: T[] } {
  const stops = new Map<string, Stop<T>>();
  const unplaced: T[] = [];
  for (const t of tasks) {
    if (!t.coordinates) {
      unplaced.push(t);
      continue;
    }
    const key = t.villaId ?? `${t.coordinates.lat},${t.coordinates.lng}`;
    const stop = stops.get(key);
    if (stop) stop.tasks.push(t);
    else stops.set(key, { n: stops.size + 1, at: t.coordinates, villaCode: t.villaCode, tasks: [t] });
  }
  return { stops: [...stops.values()], unplaced };
}

/** Google Maps opens at most this many places from a link on a phone: three on the way and the last. */
const MAX_LEG = 4;

/** Links that open the whole way in Google Maps, from where the person stands. */
export function routeLinks(stops: Array<{ at: LatLng }>): string[] {
  const out: string[] = [];
  for (let i = 0; i < stops.length; i += MAX_LEG) {
    const leg = stops.slice(i, i + MAX_LEG).map((s) => s.at);
    const url = googleDirectionsUrl(leg[leg.length - 1]);
    const way = leg.slice(0, -1).map((c) => `${c.lat.toFixed(6)},${c.lng.toFixed(6)}`);
    out.push(way.length > 0 ? `${url}&waypoints=${encodeURIComponent(way.join("|"))}` : url);
  }
  return out;
}
