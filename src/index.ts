#!/usr/bin/env node
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { loadConfig } from "./config.js";
import { createServer, SERVER_NAME, SERVER_VERSION } from "./server.js";

/**
 * stdio MCP servers communicate over stdout using JSON-RPC. Writing anything
 * else to stdout corrupts the protocol, so ALL diagnostics go to stderr.
 */
function logErr(message: string): void {
  process.stderr.write(`${message}\n`);
}

async function main(): Promise<void> {
  let config;
  try {
    config = loadConfig();
  } catch (err) {
    logErr(`[${SERVER_NAME}] ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  }

  const server = createServer(config);
  const transport = new StdioServerTransport();
  await server.connect(transport);
  logErr(`[${SERVER_NAME} v${SERVER_VERSION}] ready (base: ${config.baseUrl})`);
}

main().catch((err) => {
  logErr(`[${SERVER_NAME}] fatal: ${err instanceof Error ? err.stack ?? err.message : String(err)}`);
  process.exit(1);
});
