import { describe, expect, it } from "vitest";
import { offset, quadkey, ringAreaM2, type LngLat, type Ring } from "./geo.js";
import { buildingAt, pick } from "./lookup.js";
import { firstVertex, parseFeature, parseIndex } from "./sources/microsoft.js";
import { parseOverpass } from "./sources/osm.js";
import type { Footprint, Source } from "./sources/types.js";

const AUSTIN: LngLat = [-97.7431, 30.2672];

function box(sw: LngLat, wM: number, hM: number): Ring {
  const ne = offset(sw, wM, hM);
  return [sw, [ne[0], sw[1]], ne, [sw[0], ne[1]], sw];
}

const fake = (id: "osm" | "microsoft", list: Footprint[]): Source => ({ id, near: async () => list });

describe("geometry", () => {
  it("measures a 10 m × 20 m box as 200 m²", () => {
    expect(ringAreaM2(box(AUSTIN, 10, 20))).toBeGreaterThan(199);
    expect(ringAreaM2(box(AUSTIN, 10, 20))).toBeLessThan(201);
  });
  it("names Austin's zoom-9 Microsoft square", () => {
    expect(quadkey(AUSTIN, 9)).toBe("023130120");
  });
});

describe("pick", () => {
  const home: Footprint = { ring: box(offset(AUSTIN, -6, -6), 12, 12), source: "microsoft" };
  const shed: Footprint = { ring: box(offset(AUSTIN, 8, 0), 3, 3), source: "microsoft" };
  it("prefers the outline under the point", () => {
    expect(pick([shed, home], AUSTIN)?.footprint).toBe(home);
  });
  it("falls back to the nearest centre within 25 m, and to nothing further away", () => {
    expect(pick([shed], AUSTIN)?.inside).toBe(false);
    expect(pick([{ ring: box(offset(AUSTIN, 60, 0), 5, 5), source: "osm" }], AUSTIN)).toBeNull();
  });
});

describe("buildingAt", () => {
  it("takes OSM's outline when it is under the point, and reports sq ft and licence", async () => {
    const osm: Footprint = { ring: box(offset(AUSTIN, -5, -5), 10, 10), source: "osm", id: "way/1" };
    const r = await buildingAt(AUSTIN, { osm: fake("osm", [osm]), microsoft: fake("microsoft", []) });
    expect(r.found && r.osm_id).toBe("way/1");
    expect(r.found && r.area_sq_ft).toBeCloseTo(1076, -1);
    expect(r.found && r.licence).toBe("ODbL 1.0");
  });
  it("uses Microsoft's when OSM has none, and says when nothing is there", async () => {
    const ms: Footprint = { ring: box(offset(AUSTIN, -5, -5), 10, 10), source: "microsoft", confidence: 0.9 };
    const r = await buildingAt(AUSTIN, { osm: fake("osm", []), microsoft: fake("microsoft", [ms]) });
    expect(r.found && r.source).toBe("Microsoft Global ML Building Footprints");
    const none = await buildingAt(AUSTIN, { osm: fake("osm", []), microsoft: fake("microsoft", []) });
    expect(none.found).toBe(false);
  });
  it("keeps going when a source fails", async () => {
    const ms: Footprint = { ring: box(offset(AUSTIN, -5, -5), 10, 10), source: "microsoft" };
    const broken: Source = { id: "osm", near: async () => { throw new Error("down"); } };
    const r = await buildingAt(AUSTIN, { osm: broken, microsoft: fake("microsoft", [ms]) });
    expect(r.found).toBe(true);
  });
});

describe("parsers", () => {
  it("reads Microsoft's index and lines", () => {
    const rows = parseIndex("Location,QuadKey,Url,Size,UploadDate\nUnitedStates,023130120,https://x/a.csv.gz,40.6MB,2026-02-23\n");
    expect(rows).toEqual([{ location: "UnitedStates", quadkey: "023130120", url: "https://x/a.csv.gz" }]);
    const line = '{"type": "Feature", "properties": { "height": -1.0, "confidence": 0.94},"geometry": {"type": "Polygon","coordinates": [[[27.85, 9.72], [27.86, 9.72], [27.86, 9.73], [27.85, 9.72]]]}}';
    expect(firstVertex(line)).toEqual([27.85, 9.72]);
    const f = parseFeature(line);
    expect(f?.confidence).toBe(0.94);
    expect(f?.heightM).toBeNull();
  });
  it("reads Overpass ways and closes open rings", () => {
    const out = parseOverpass({ elements: [{ type: "way", id: 7, tags: { building: "house", "addr:housenumber": "1", note: "x" }, geometry: [{ lat: 0, lon: 0 }, { lat: 0, lon: 1e-4 }, { lat: 1e-4, lon: 1e-4 }] }] });
    expect(out[0].ring).toHaveLength(4);
    expect(out[0].tags).toEqual({ building: "house", "addr:housenumber": "1" });
  });
});

describe("osm source", () => {
  it("tries the next Overpass server when one fails, and says which failed when all do", async () => {
    const { osmSource } = await import("./sources/osm.js");
    const realFetch = globalThis.fetch;
    const seen: string[] = [];
    globalThis.fetch = (async (url: string) => {
      seen.push(new URL(url).host);
      if (url.includes("down")) return new Response("<?xml version='1.0'?><html>error</html>", { status: 200 });
      return new Response(JSON.stringify({ elements: [] }), { status: 200 });
    }) as typeof fetch;
    try {
      expect(await osmSource(["https://down.test/api", "https://up.test/api"]).near(AUSTIN, 30)).toEqual([]);
      expect(seen).toEqual(["down.test", "up.test"]);
      await expect(osmSource(["https://down.test/api"]).near(AUSTIN, 30)).rejects.toThrow(/down\.test answered with an error page/);
    } finally {
      globalThis.fetch = realFetch;
    }
  });
});
