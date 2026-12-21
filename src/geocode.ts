import type { LngLat } from "./geo.js";
import { USER_AGENT } from "./http.js";

/**
 * Address → point with OpenStreetMap's Nominatim. The public server allows
 * one request a second and asks for an identifying User-Agent; point
 * NOMINATIM_URL at your own instance for anything heavier.
 */

export interface Geocoded {
  point: LngLat;
  label: string;
  /** "house" when Nominatim matched the house itself, else the street or place it fell back to. */
  precision: "house" | "street" | "place";
}

let last = 0;
async function politely(): Promise<void> {
  const wait = last + 1100 - Date.now();
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  last = Date.now();
}

export async function geocode(address: string, endpoint = process.env.NOMINATIM_URL || "https://nominatim.openstreetmap.org"): Promise<Geocoded | null> {
  await politely();
  const url = `${endpoint.replace(/\/$/, "")}/search?format=jsonv2&limit=1&addressdetails=0&q=${encodeURIComponent(address)}`;
  const res = await fetch(url, { headers: { "user-agent": USER_AGENT, "accept-language": "en" }, signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new Error(`Nominatim answered ${res.status}`);
  const [hit] = (await res.json()) as { lat: string; lon: string; display_name: string; addresstype?: string; type?: string; category?: string }[];
  if (!hit) return null;
  const kind = hit.addresstype ?? hit.type ?? "";
  const precision = kind === "house" || kind === "building" || hit.category === "building" ? "house" : kind === "road" ? "street" : "place";
  return { point: [Number(hit.lon), Number(hit.lat)], label: hit.display_name, precision };
}
