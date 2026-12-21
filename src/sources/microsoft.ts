import { createReadStream, existsSync } from "node:fs";
import { appendFile, mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { createGunzip } from "node:zlib";
import { createInterface } from "node:readline";
import { close, offset, quadkey, type LngLat, type Ring } from "../geo.js";
import { USER_AGENT } from "../http.js";
import type { Footprint, Source } from "./types.js";

/**
 * Microsoft Global ML Building Footprints (ODbL), straight from Microsoft's
 * public files: https://github.com/microsoft/GlobalMLBuildingFootprints
 *
 * Microsoft publishes one gzipped GeoJSON-lines file per country and zoom-9
 * quadkey (~70 km square; Austin's is 40 MB). The first lookup in a square
 * downloads it once and splits it into zoom-15 tiles (~1 km) on disk; every
 * later lookup there reads one or two small tiles. Cache: BFM_CACHE_DIR, or
 * ~/.cache/building-footprints-mcp.
 */

const INDEX_URL = "https://minedbuildings.z5.web.core.windows.net/global-buildings/dataset-links.csv";
const INDEX_MAX_AGE_MS = 30 * 24 * 3600 * 1000;
const REGION_Z = 9;
const TILE_Z = 15;
/** A building is filed under the tile of its first vertex, so look this much further out. */
const BUILDING_REACH_M = 80;
const FLUSH_BYTES = 16 * 1024 * 1024;

export interface IndexRow {
  location: string;
  quadkey: string;
  url: string;
}

export function parseIndex(csv: string): IndexRow[] {
  const rows: IndexRow[] = [];
  for (const line of csv.split("\n").slice(1)) {
    const [location, qk, url] = line.split(",");
    if (location && qk && url?.startsWith("https://")) rows.push({ location, quadkey: qk, url });
  }
  return rows;
}

/** The first vertex of a GeoJSON-lines feature, without parsing the whole line. */
export function firstVertex(line: string): LngLat | null {
  const m = /"coordinates"\s*:\s*\[\s*\[\s*\[\s*(-?\d+(?:\.\d+)?(?:e-?\d+)?)\s*,\s*(-?\d+(?:\.\d+)?(?:e-?\d+)?)/.exec(line);
  return m ? [Number(m[1]), Number(m[2])] : null;
}

export function parseFeature(line: string): Footprint | null {
  try {
    const f = JSON.parse(line) as {
      properties?: { height?: number; confidence?: number };
      geometry?: { type: string; coordinates: number[][][] };
    };
    if (f.geometry?.type !== "Polygon") return null;
    const ring = close(f.geometry.coordinates[0].map((c) => [c[0], c[1]] as LngLat)) as Ring;
    if (ring.length < 4) return null;
    const h = f.properties?.height;
    return {
      ring,
      source: "microsoft",
      confidence: typeof f.properties?.confidence === "number" && f.properties.confidence >= 0 ? Math.round(f.properties.confidence * 100) / 100 : undefined,
      heightM: typeof h === "number" && h > 0 ? Math.round(h * 10) / 10 : null
    };
  } catch {
    return null;
  }
}

/** The quadkeys at zoom z of the point and of the points radiusM away in each direction. */
export function quadkeysAround(point: LngLat, radiusM: number, z: number): string[] {
  const keys = new Set<string>();
  for (const [e, n] of [[0, 0], [radiusM, 0], [-radiusM, 0], [0, radiusM], [0, -radiusM], [radiusM, radiusM], [-radiusM, -radiusM], [radiusM, -radiusM], [-radiusM, radiusM]]) {
    keys.add(quadkey(offset(point, e, n), z));
  }
  return [...keys];
}

export function microsoftSource(cacheDir = process.env.BFM_CACHE_DIR || join(homedir(), ".cache", "building-footprints-mcp")): Source {
  const root = join(cacheDir, "microsoft");
  let index: Promise<IndexRow[]> | null = null;
  const preparing = new Map<string, Promise<boolean>>();

  async function loadIndex(): Promise<IndexRow[]> {
    const file = join(root, "dataset-links.csv");
    const fresh = await stat(file).then((s) => Date.now() - s.mtimeMs < INDEX_MAX_AGE_MS).catch(() => false);
    if (!fresh) {
      const res = await fetch(INDEX_URL, { headers: { "user-agent": USER_AGENT }, signal: AbortSignal.timeout(60_000) });
      if (!res.ok) throw new Error(`Microsoft's file index answered ${res.status}`);
      await mkdir(root, { recursive: true });
      await writeFile(file, await res.text());
    }
    return parseIndex(await readFile(file, "utf8"));
  }

  /** Downloads and splits a zoom-9 square once. False when Microsoft has no file for it. */
  async function prepare(region: string): Promise<boolean> {
    const dir = join(root, region);
    if (existsSync(join(dir, ".done"))) return true;
    index ??= loadIndex().catch((e) => {
      index = null;
      throw e;
    });
    const rows = (await index).filter((r) => r.quadkey === region);
    if (!rows.length) return false;

    const tmp = `${dir}.part-${process.pid}`;
    await rm(tmp, { recursive: true, force: true });
    await mkdir(tmp, { recursive: true });
    let buffered = new Map<string, string[]>();
    let size = 0;
    const flush = async () => {
      const b = buffered;
      buffered = new Map();
      size = 0;
      for (const [tile, lines] of b) await appendFile(join(tmp, `${tile}.geojsonl`), lines.join("\n") + "\n");
    };
    for (const row of rows) {
      const res = await fetch(row.url, { headers: { "user-agent": USER_AGENT }, signal: AbortSignal.timeout(10 * 60_000) });
      if (!res.ok || !res.body) throw new Error(`Microsoft's file for ${row.location} ${region} answered ${res.status}`);
      const lines = createInterface({ input: Readable.fromWeb(res.body as never).pipe(createGunzip()), crlfDelay: Infinity });
      for await (const line of lines) {
        const v = firstVertex(line);
        if (!v) continue;
        const tile = quadkey(v, TILE_Z);
        let list = buffered.get(tile);
        if (!list) buffered.set(tile, (list = []));
        list.push(line);
        size += line.length;
        if (size > FLUSH_BYTES) await flush();
      }
    }
    await flush();
    await writeFile(join(tmp, ".done"), new Date().toISOString());
    await rm(dir, { recursive: true, force: true });
    await rename(tmp, dir);
    return true;
  }

  async function readTile(region: string, tile: string): Promise<Footprint[]> {
    const file = join(root, region, `${tile}.geojsonl`);
    if (!existsSync(file)) return [];
    const out: Footprint[] = [];
    const lines = createInterface({ input: createReadStream(file), crlfDelay: Infinity });
    for await (const line of lines) {
      const f = line && parseFeature(line);
      if (f) out.push(f);
    }
    return out;
  }

  return {
    id: "microsoft",
    async near(point, radiusM) {
      const tiles = quadkeysAround(point, radiusM + BUILDING_REACH_M, TILE_Z);
      const regions = [...new Set(tiles.map((t) => t.slice(0, REGION_Z)))];
      const ready = await Promise.all(
        regions.map((r) => {
          let p = preparing.get(r);
          if (!p) {
            p = prepare(r).finally(() => preparing.delete(r));
            preparing.set(r, p);
          }
          return p.then((ok) => [r, ok] as const);
        })
      );
      const have = new Set(ready.filter(([, ok]) => ok).map(([r]) => r));
      const found = await Promise.all(tiles.filter((t) => have.has(t.slice(0, REGION_Z))).map((t) => readTile(t.slice(0, REGION_Z), t)));
      return found.flat();
    }
  };
}
