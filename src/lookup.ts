import { centroid, contains, distanceM, FT_PER_M, perimeterM, ringAreaM2, SQ_FT_PER_M2, type LngLat } from "./geo.js";
import { LICENCES, type Footprint, type Source, type SourceId } from "./sources/types.js";

/** A building whose centre is this close counts when the point is on the lawn or the street. */
export const NEAR_M = 25;

export type SourceChoice = "auto" | SourceId;

export interface Picked {
  footprint: Footprint;
  /** True when the point is inside the outline. */
  inside: boolean;
  distanceM: number;
}

/** The building under the point, else the one whose centre is nearest within NEAR_M. */
export function pick(footprints: Footprint[], point: LngLat): Picked | null {
  let best: Picked | null = null;
  for (const f of footprints) {
    const d = distanceM(point, centroid(f.ring));
    if (contains(f.ring, point)) {
      // Under the point: the smallest such outline wins (a house inside a mapped compound).
      if (!best?.inside || ringAreaM2(f.ring) < ringAreaM2(best.footprint.ring)) best = { footprint: f, inside: true, distanceM: d };
    } else if (!best?.inside && d <= NEAR_M && (!best || d < best.distanceM)) {
      best = { footprint: f, inside: false, distanceM: d };
    }
  }
  return best;
}

export interface BuildingResult {
  found: true;
  point: LngLat;
  match: "inside" | "nearest";
  distance_m: number;
  area_m2: number;
  area_sq_ft: number;
  perimeter_m: number;
  perimeter_ft: number;
  source: string;
  licence: string;
  attribution: string;
  confidence?: number;
  height_m?: number;
  osm_id?: string;
  osm_tags?: Record<string, string>;
  /** GeoJSON Feature of the outline. */
  outline: { type: "Feature"; properties: Record<string, unknown>; geometry: { type: "Polygon"; coordinates: LngLat[][] } };
  notes: string[];
}

export interface NotFound {
  found: false;
  point: LngLat;
  searched: SourceId[];
  notes: string[];
}

const round = (n: number, d = 0) => Math.round(n * 10 ** d) / 10 ** d;

export function describe(point: LngLat, picked: Picked): BuildingResult {
  const { footprint: f } = picked;
  const area = ringAreaM2(f.ring);
  const per = perimeterM(f.ring);
  const lic = LICENCES[f.source];
  const notes = ["Area is the footprint seen from above. A pitched roof's surface is larger: multiply by sqrt(1 + (rise/12)^2), e.g. 1.118 for a 6/12 pitch."];
  if (!picked.inside) notes.push(`The point is outside every outline; this is the nearest building, ${round(picked.distanceM)} m away.`);
  if (f.source === "microsoft") notes.push("Microsoft's outlines are machine-traced from aerial imagery: usually close on area, but parts under tree canopy can be missed.");
  return {
    found: true,
    point,
    match: picked.inside ? "inside" : "nearest",
    distance_m: round(picked.distanceM, 1),
    area_m2: round(area, 1),
    area_sq_ft: round(area * SQ_FT_PER_M2),
    perimeter_m: round(per, 1),
    perimeter_ft: round(per * FT_PER_M),
    source: lic.name,
    licence: lic.licence,
    attribution: lic.credit,
    ...(f.confidence !== undefined ? { confidence: f.confidence } : {}),
    ...(f.heightM ? { height_m: f.heightM } : {}),
    ...(f.id ? { osm_id: f.id } : {}),
    ...(f.tags && Object.keys(f.tags).length ? { osm_tags: f.tags } : {}),
    outline: { type: "Feature", properties: { source: f.source }, geometry: { type: "Polygon", coordinates: [f.ring] } },
    notes
  };
}

/**
 * auto: OpenStreetMap first when its outline is under the point (mapped by
 * hand, often with an address), else Microsoft's, else whatever is nearest.
 */
export async function buildingAt(point: LngLat, sources: Record<SourceId, Source>, choice: SourceChoice = "auto"): Promise<BuildingResult | NotFound> {
  const order: SourceId[] = choice === "auto" ? ["osm", "microsoft"] : [choice];
  const errors: string[] = [];
  const candidates: Picked[] = [];
  for (const id of order) {
    try {
      const p = pick(await sources[id].near(point, NEAR_M + 20), point);
      if (p?.inside) return describe(point, p);
      if (p) candidates.push(p);
    } catch (e) {
      errors.push(`${LICENCES[id].name}: ${(e as Error).message}`);
    }
  }
  const nearest = candidates.sort((a, b) => a.distanceM - b.distanceM)[0];
  if (nearest) return describe(point, nearest);
  const notes = [`No building outline within ${NEAR_M} m of this point.`];
  if (errors.length) notes.push(`Some sources failed: ${errors.join("; ")}`);
  return { found: false, point, searched: order, notes };
}
