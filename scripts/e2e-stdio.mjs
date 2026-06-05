/**
 * End-to-end stdio test: spawn the BUILT server (dist/index.js) as a real
 * subprocess over stdio, run the MCP handshake, and list tools. This proves the
 * published entrypoint works AND that nothing leaks to stdout (a stray
 * stdout write would break JSON-RPC framing and fail this test).
 *
 * Run after `npm run build`:  node scripts/e2e-stdio.mjs
 */
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const transport = new StdioClientTransport({
  command: "node",
  args: ["dist/index.js"],
  env: {
    ...process.env,
    KLING_ACCESS_KEY: "e2e-access",
    KLING_SECRET_KEY: "e2e-secret",
  },
  stderr: "inherit",
});

const client = new Client({ name: "e2e", version: "0.0.0" });
await client.connect(transport);

const { tools } = await client.listTools();
console.log(`handshake OK — server advertised ${tools.length} tools over stdio`);

const must = [
  "kling_text_to_video",
  "kling_image_to_video",
  "kling_virtual_try_on",
  "kling_wait_for_task",
  "kling_account_balance",
];
const names = new Set(tools.map((t) => t.name));
const missing = must.filter((m) => !names.has(m));

await client.close();

if (missing.length) {
  console.error("❌ missing expected tools:", missing.join(", "));
  process.exit(1);
}
console.log("✅ stdio e2e passed: clean JSON-RPC stream, all key tools present.");
