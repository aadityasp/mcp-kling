/**
 * Runtime smoke test: link an in-memory client/server pair, list every tool,
 * and validate that each tool exposes a usable JSON input schema. Verifies tool
 * registration and Zod→JSON-Schema conversion without making any Kling API call.
 *
 * Run: node --import tsx scripts/smoke.ts
 */
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createServer } from "../src/server.js";

async function main(): Promise<void> {
  const server = createServer({
    accessKey: "smoke-access",
    secretKey: "smoke-secret",
    baseUrl: "https://api-singapore.klingai.com",
    timeoutMs: 60_000,
    outputDir: "/tmp/kling-output",
    autoDownload: false,
  });

  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "smoke", version: "0.0.0" });

  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

  const { tools } = await client.listTools();
  tools.sort((a, b) => a.name.localeCompare(b.name));

  let problems = 0;
  for (const t of tools) {
    const schema = t.inputSchema as { type?: string; properties?: Record<string, unknown> } | undefined;
    const ok = schema?.type === "object" && typeof schema.properties === "object";
    if (!ok) {
      problems++;
      console.error(`  ✗ ${t.name}: missing/invalid inputSchema`);
    }
    if (!t.description || t.description.length < 10) {
      problems++;
      console.error(`  ✗ ${t.name}: missing description`);
    }
  }

  console.log(`\nRegistered ${tools.length} tools:`);
  for (const t of tools) {
    const props = Object.keys((t.inputSchema as { properties?: object }).properties ?? {}).length;
    console.log(`  • ${t.name.padEnd(38)} (${props} params)`);
  }

  await client.close();
  await server.close();

  if (problems > 0) {
    console.error(`\n❌ ${problems} schema problem(s) found.`);
    process.exit(1);
  }
  console.log(`\n✅ All ${tools.length} tools registered with valid schemas.`);
}

main().catch((err) => {
  console.error("smoke test failed:", err);
  process.exit(1);
});
