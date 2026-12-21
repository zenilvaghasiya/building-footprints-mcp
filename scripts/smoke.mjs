// Starts the built server over stdio and calls each tool, as an MCP client would.
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const client = new Client({ name: "smoke", version: "0" });
await client.connect(new StdioClientTransport({ command: "node", args: ["dist/index.js"], env: { ...process.env } }));
console.log("tools:", (await client.listTools()).tools.map((t) => t.name).join(", "));

const calls = [
  ["building_at_point", { lat: 30.2747, lng: -97.7404 }],
  ["building_at_point", { lat: 30.2747, lng: -97.7404, source: "microsoft" }],
  ["building_at_address", { address: "1010 Colorado St, Austin, TX" }],
  ["building_at_point", { lat: 0, lng: -150 }]
];
for (const [name, args] of calls) {
  const t = Date.now();
  const r = await client.callTool({ name, arguments: args });
  const text = r.content[0].text;
  let s;
  try { const j = JSON.parse(text); s = JSON.stringify({ found: j.found, match: j.match, sq_ft: j.area_sq_ft, source: j.source, precision: j.geocoded?.precision, notes: j.notes?.length }); } catch { s = text; }
  console.log(name, JSON.stringify(args), `${Date.now() - t} ms`, r.isError ? "ERROR" : "", s);
}
await client.close();
