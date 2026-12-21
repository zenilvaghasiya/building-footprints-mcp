#!/usr/bin/env node
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { geocode } from "./geocode.js";
import { buildingAt, type SourceChoice } from "./lookup.js";
import { microsoftSource } from "./sources/microsoft.js";
import { osmSource } from "./sources/osm.js";

const sources = { microsoft: microsoftSource(), osm: osmSource() };

const server = new McpServer({ name: "building-footprints", version: "0.1.0" });

const sourceArg = z
  .enum(["auto", "osm", "microsoft"])
  .optional()
  .describe("Where to look. auto (default): OpenStreetMap, then Microsoft's ML footprints. The first Microsoft lookup in an area downloads that area's file once (up to ~100 MB) and can take a minute.");

function reply(value: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(value, null, 2) }] };
}

function failure(message: string) {
  return { content: [{ type: "text" as const, text: message }], isError: true };
}

server.registerTool(
  "building_at_point",
  {
    title: "Building footprint at a point",
    description:
      "Returns the building outline at a latitude/longitude, with its footprint area (m², sq ft) and perimeter, from open data (OpenStreetMap, Microsoft Global ML Building Footprints). If the point is on a lawn or street, returns the nearest building within 25 m.",
    inputSchema: {
      lat: z.number().min(-90).max(90).describe("Latitude, WGS84."),
      lng: z.number().min(-180).max(180).describe("Longitude, WGS84."),
      source: sourceArg
    },
    annotations: { readOnlyHint: true, openWorldHint: true }
  },
  async ({ lat, lng, source }) => {
    try {
      return reply(await buildingAt([lng, lat], sources, (source ?? "auto") as SourceChoice));
    } catch (e) {
      return failure(`Lookup failed: ${(e as Error).message}`);
    }
  }
);

server.registerTool(
  "building_at_address",
  {
    title: "Building footprint at an address",
    description:
      "Geocodes a street address with OpenStreetMap's Nominatim, then returns the building outline there with its footprint area and perimeter. Nominatim can place an address on the street or town rather than the house; the result says which.",
    inputSchema: {
      address: z.string().min(5).describe("Full address with town and country or state, e.g. \"1010 Colorado St, Austin, TX\"."),
      source: sourceArg
    },
    annotations: { readOnlyHint: true, openWorldHint: true }
  },
  async ({ address, source }) => {
    try {
      const hit = await geocode(address);
      if (!hit) return failure("Nominatim could not find that address. Check the spelling, include the town, or use building_at_point with coordinates.");
      const result = await buildingAt(hit.point, sources, (source ?? "auto") as SourceChoice);
      const notes = [...result.notes];
      if (hit.precision !== "house") notes.unshift(`Nominatim matched the ${hit.precision}, not the house, so this may be a neighbouring building. Pass exact coordinates to building_at_point if you have them.`);
      return reply({ geocoded: { label: hit.label, precision: hit.precision, attribution: "Geocoding © OpenStreetMap contributors (Nominatim)" }, ...result, notes });
    } catch (e) {
      return failure(`Lookup failed: ${(e as Error).message}`);
    }
  }
);

await server.connect(new StdioServerTransport());
