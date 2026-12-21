# building-footprints-mcp

An MCP server that answers one question well: **what building is at this address, and how big is it?**

Give it an address or a point. It returns the building's outline as GeoJSON, its footprint area (m² and sq ft) and its perimeter, from open data:

- **OpenStreetMap** buildings, through the Overpass API (mapped by hand, often with an address)
- **Microsoft Global ML Building Footprints**, read straight from Microsoft's public files (machine-traced, covers most of the world)

No API key, no account, no database to set up.

## Tools

| Tool | Input | Returns |
|---|---|---|
| `building_at_address` | `address`, optional `source` | The address as geocoded (Nominatim), how precisely it matched, and the building there |
| `building_at_point` | `lat`, `lng`, optional `source` | The building under the point, or the nearest one within 25 m |

`source` is `auto` (default: OpenStreetMap when its outline is under the point, otherwise Microsoft's), `osm` or `microsoft`.

`building_at_address` for 1010 Colorado St, Austin, TX (trimmed):

```json
{
  "found": true,
  "match": "inside",
  "area_m2": 733.2,
  "area_sq_ft": 7892,
  "perimeter_m": 134.7,
  "perimeter_ft": 442,
  "source": "Microsoft Global ML Building Footprints",
  "licence": "ODbL 1.0",
  "attribution": "Building footprints © Microsoft, ODbL",
  "height_m": 11.3,
  "outline": { "type": "Feature", "geometry": { "type": "Polygon", "coordinates": [[[-97.742958, 30.272808], "…"]] } },
  "notes": ["Area is the footprint seen from above. A pitched roof's surface is larger: multiply by sqrt(1 + (rise/12)^2), e.g. 1.118 for a 6/12 pitch.", "…"]
}
```

Ask your assistant things like *"How big is the building at 1010 Colorado St, Austin?"* or *"What's the footprint of the building at 51.5007, -0.1246?"*

## Install

Needs Node 20 or newer.

```bash
git clone https://github.com/zenilvaghasiya/building-footprints-mcp
cd building-footprints-mcp
npm install && npm run build
```

**Claude Code**

```bash
claude mcp add building-footprints -- node /path/to/building-footprints-mcp/dist/index.js
```

**Claude Desktop, Cursor and other clients** (`mcpServers` config):

```json
{
  "mcpServers": {
    "building-footprints": {
      "command": "node",
      "args": ["/path/to/building-footprints-mcp/dist/index.js"]
    }
  }
}
```

## How it works

- **Microsoft.** Microsoft publishes one gzipped GeoJSON-lines file per country and zoom-9 quadkey (a square about 70 km across; Austin's is 40 MB). The first lookup in a square downloads that file once and splits it into zoom-15 tiles (about 1 km) on disk. Every later lookup there reads one or two small tiles: about 5 ms.
- **OpenStreetMap.** One Overpass query for buildings within 45 m. Public Overpass servers are often busy, so it tries several in turn and skips one that just failed for five minutes.
- **Picking the building.** The outline that contains the point wins (the smallest one, if several do). If the point is on a lawn or a street, the nearest building whose centre is within 25 m.
- **Measuring.** Area is computed by projecting the ring to metres around its own centre on the WGS84 ellipsoid (within about 0.01% of a geodesic area at building size). Perimeter uses great-circle distances.

## Settings

| Variable | Default | |
|---|---|---|
| `BFM_CACHE_DIR` | `~/.cache/building-footprints-mcp` | Where Microsoft's split tiles are kept |
| `OVERPASS_URL` | three public servers | Your own Overpass server(s), comma-separated |
| `NOMINATIM_URL` | `https://nominatim.openstreetmap.org` | Your own Nominatim, for more than light use |
| `BFM_USER_AGENT` | `building-footprints-mcp/0.1` | Identifies you to Overpass and Nominatim |

## Limits

- It measures the **footprint seen from above**, not the roof surface, floor area or lot.
- Microsoft's outlines are machine-traced from imagery. In tests on 112 Austin homes against the city's surveyed footprints they came out at a median 99% of surveyed area, but parts hidden under tree canopy can be missed.
- Nominatim sometimes places an address on the street or the town rather than the house. The answer says so (`geocoded.precision`); pass coordinates to `building_at_point` when you have them.
- Buildings mapped in OpenStreetMap as multipolygon relations (large buildings with courtyards) are skipped; Microsoft's outline is used instead.
- The public Nominatim server allows one request a second, and this server waits accordingly. Run your own for batch work.

## Data and licences

The code is MIT. The data is not ours, and its licences travel with it:

- Microsoft Global ML Building Footprints: [ODbL 1.0](https://opendatacommons.org/licenses/odbl/), © Microsoft
- OpenStreetMap: [ODbL 1.0](https://www.openstreetmap.org/copyright), © OpenStreetMap contributors
- Geocoding: Nominatim, © OpenStreetMap contributors; follow its [usage policy](https://operations.osmfoundation.org/policies/nominatim/)

Every answer includes the `attribution` line for the outline it returns. Show it wherever you show the outline.

## Development

```bash
npm test            # unit tests, no network
npm run build
node scripts/smoke.mjs   # starts the server over stdio and calls each tool against the live sources
```

---

Built by the maker of [SatelliteQuotes](https://www.satellitequotes.com).
