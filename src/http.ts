/**
 * Public APIs (Nominatim, Overpass) ask clients to identify themselves.
 * No personal contact details. Set BFM_USER_AGENT to add your own.
 */
export const USER_AGENT = process.env.BFM_USER_AGENT || "building-footprints-mcp/0.1 (open-source MCP server)";
