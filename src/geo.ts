/** Small geometry helpers: enough for building-sized polygons, no dependencies. */

export type LngLat = [number, number];
/** A closed ring, first point equal to the last. */
export type Ring = LngLat[];

// WGS84
const A = 6378137;
const E2 = 0.00669437999014;
const rad = (d: number) => (d * Math.PI) / 180;

export const SQ_FT_PER_M2 = 10.7639;
export const FT_PER_M = 3.28084;

/** Metres per degree of longitude and latitude at a latitude, on the WGS84 ellipsoid. */
export function metresPerDegree(lat: number): { x: number; y: number } {
  const s = Math.sin(rad(lat));
  const w = Math.sqrt(1 - E2 * s * s);
  const n = A / w; // prime vertical radius
  const m = (A * (1 - E2)) / (w * w * w); // meridional radius
  return { x: rad(1) * n * Math.cos(rad(lat)), y: rad(1) * m };
}

/**
 * Area of a ring in m²: projected to metres around its own centre on the
 * WGS84 ellipsoid, then the shoelace formula. For anything building-sized
 * this is within ~0.01% of a geodesic area.
 */
export function ringAreaM2(ring: Ring): number {
  if (ring.length < 4) return 0;
  const [lng0, lat0] = centroid(ring);
  const k = metresPerDegree(lat0);
  let sum = 0;
  for (let i = 0; i < ring.length - 1; i++) {
    const x1 = (ring[i][0] - lng0) * k.x;
    const y1 = (ring[i][1] - lat0) * k.y;
    const x2 = (ring[i + 1][0] - lng0) * k.x;
    const y2 = (ring[i + 1][1] - lat0) * k.y;
    sum += x1 * y2 - x2 * y1;
  }
  return Math.abs(sum / 2);
}

const R = 6371008.8; // mean Earth radius, for distances

export function distanceM(a: LngLat, b: LngLat): number {
  const dLat = rad(b[1] - a[1]);
  const dLng = rad(b[0] - a[0]);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a[1])) * Math.cos(rad(b[1])) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function perimeterM(ring: Ring): number {
  let p = 0;
  for (let i = 0; i < ring.length - 1; i++) p += distanceM(ring[i], ring[i + 1]);
  return p;
}

/** Mean of the vertices (first/last counted once). Good enough to rank nearby buildings. */
export function centroid(ring: Ring): LngLat {
  const pts = closed(ring) ? ring.slice(0, -1) : ring;
  return [pts.reduce((s, p) => s + p[0], 0) / pts.length, pts.reduce((s, p) => s + p[1], 0) / pts.length];
}

export function closed(ring: Ring): boolean {
  return ring.length > 1 && ring[0][0] === ring[ring.length - 1][0] && ring[0][1] === ring[ring.length - 1][1];
}

export function close(ring: Ring): Ring {
  return closed(ring) ? ring : [...ring, ring[0]];
}

/** Ray casting. */
export function contains(ring: Ring, [x, y]: LngLat): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Bing Maps quadkey of the tile holding a point. Microsoft's files are named by the zoom-9 one. */
export function quadkey([lng, lat]: LngLat, z: number): string {
  const s = Math.sin(rad(lat));
  const n = 2 ** z;
  const tx = Math.min(n - 1, Math.max(0, Math.floor(((lng + 180) / 360) * n)));
  const ty = Math.min(n - 1, Math.max(0, Math.floor((0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n)));
  let k = "";
  for (let i = z; i > 0; i--) {
    const m = 1 << (i - 1);
    k += String((tx & m ? 1 : 0) + (ty & m ? 2 : 0));
  }
  return k;
}

/** The point moved by metres east and north. */
export function offset([lng, lat]: LngLat, eastM: number, northM: number): LngLat {
  const k = metresPerDegree(lat);
  return [lng + eastM / k.x, lat + northM / k.y];
}
