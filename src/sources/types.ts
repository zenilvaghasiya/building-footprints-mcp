import type { LngLat, Ring } from "../geo.js";

export type SourceId = "microsoft" | "osm";

export interface Footprint {
  ring: Ring;
  source: SourceId;
  /** OSM way id, e.g. "way/123". */
  id?: string;
  /** Microsoft's model confidence, 0–1. */
  confidence?: number;
  /** Microsoft's estimated height in metres, when it has one. */
  heightM?: number | null;
  /** A few useful OSM tags (building, levels, height, address). */
  tags?: Record<string, string>;
}

export interface Source {
  id: SourceId;
  /** Every footprint with a vertex or centre within radiusM of the point. */
  near(point: LngLat, radiusM: number): Promise<Footprint[]>;
}

export const LICENCES: Record<SourceId, { name: string; licence: string; credit: string }> = {
  microsoft: {
    name: "Microsoft Global ML Building Footprints",
    licence: "ODbL 1.0",
    credit: "Building footprints © Microsoft, ODbL"
  },
  osm: {
    name: "OpenStreetMap",
    licence: "ODbL 1.0",
    credit: "© OpenStreetMap contributors, ODbL"
  }
};
