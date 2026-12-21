import { close, type LngLat } from "../geo.js";
import { USER_AGENT } from "../http.js";
import type { Footprint, Source } from "./types.js";

/**
 * OpenStreetMap buildings through the Overpass API. Ways only: a building
 * mapped as a multipolygon relation (big or with courtyards) is skipped,
 * which costs little for houses.
 */

const KEEP_TAGS = ["building", "building:levels", "height", "roof:shape", "addr:housenumber", "addr:street", "addr:postcode", "addr:city", "name"];

interface OverpassWay {
  type: "way";
  id: number;
  tags?: Record<string, string>;
  geometry?: { lat: number; lon: number }[];
}

export function overpassQuery([lng, lat]: LngLat, radiusM: number): string {
  return `[out:json][timeout:8];way["building"](around:${Math.round(radiusM)},${lat},${lng});out geom tags;`;
}

export function parseOverpass(json: { elements?: OverpassWay[] }): Footprint[] {
  const out: Footprint[] = [];
  for (const el of json.elements ?? []) {
    if (el.type !== "way" || !el.geometry || el.geometry.length < 3) continue;
    const ring = close(el.geometry.map((g) => [g.lon, g.lat] as LngLat));
    if (ring.length < 4) continue;
    const tags: Record<string, string> = {};
    for (const k of KEEP_TAGS) if (el.tags?.[k]) tags[k] = el.tags[k];
    out.push({ ring, source: "osm", id: `way/${el.id}`, tags });
  }
  return out;
}

/**
 * Public Overpass servers, tried in turn: any one of them is often slow or
 * down (overpass-api.de timed out on 20 Dec 2026 while private.coffee
 * answered in a second). OVERPASS_URL, comma-separated, replaces the list.
 */
export const OVERPASS_ENDPOINTS = [
  "https://overpass.private.coffee/api/interpreter",
  "https://overpass-api.de/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter"
];

export function osmSource(endpoints = process.env.OVERPASS_URL ? process.env.OVERPASS_URL.split(",").map((u) => u.trim()) : OVERPASS_ENDPOINTS): Source {
  /** A server that just failed is tried last for five minutes, so one outage doesn't slow every lookup. */
  const failedAt = new Map<string, number>();
  const order = () => [...endpoints].sort((a, b) => Number((failedAt.get(a) ?? 0) > Date.now() - 300_000) - Number((failedAt.get(b) ?? 0) > Date.now() - 300_000));
  return {
    id: "osm",
    async near(point, radiusM) {
      const failures: string[] = [];
      for (const endpoint of order()) {
        try {
          const res = await fetch(endpoint, {
            method: "POST",
            headers: { "content-type": "application/x-www-form-urlencoded", "user-agent": USER_AGENT },
            body: "data=" + encodeURIComponent(overpassQuery(point, radiusM)),
            signal: AbortSignal.timeout(8_000)
          });
          if (!res.ok) throw new Error(`answered ${res.status}`);
          const body = await res.text();
          if (!body.trimStart().startsWith("{")) throw new Error("answered with an error page (server busy or down)");
          const json = JSON.parse(body) as { elements?: OverpassWay[] };
          if (!Array.isArray(json.elements)) throw new Error("answered without results");
          failedAt.delete(endpoint);
          return parseOverpass(json);
        } catch (e) {
          failedAt.set(endpoint, Date.now());
          failures.push(`${new URL(endpoint).host} ${(e as Error).name === "TimeoutError" ? "timed out" : (e as Error).message}`);
        }
      }
      throw new Error(`no Overpass server answered (${failures.join(", ")})`);
    }
  };
}
