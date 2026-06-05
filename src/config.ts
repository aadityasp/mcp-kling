import path from "node:path";
import os from "node:os";

export interface AppConfig {
  accessKey: string;
  secretKey: string;
  baseUrl: string;
  timeoutMs: number;
  outputDir: string;
  autoDownload: boolean;
}

const DEFAULT_BASE_URL = "https://api-singapore.klingai.com";

/**
 * Load configuration from environment variables. Credentials are required;
 * everything else has a sensible default. Throws with a helpful message if the
 * credentials are missing so the MCP client surfaces a clear startup error.
 */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const accessKey = env.KLING_ACCESS_KEY?.trim();
  const secretKey = env.KLING_SECRET_KEY?.trim();

  if (!accessKey || !secretKey) {
    throw new Error(
      "Missing Kling credentials. Set KLING_ACCESS_KEY and KLING_SECRET_KEY " +
        "(get them at https://app.klingai.com/global/dev/api-key). In an MCP " +
        'client, add them under the server\'s "env" block.',
    );
  }

  const timeoutMs = env.KLING_TIMEOUT_MS ? Number(env.KLING_TIMEOUT_MS) : 60_000;

  const outputDir = env.KLING_OUTPUT_DIR?.trim()
    ? path.resolve(expandHome(env.KLING_OUTPUT_DIR.trim()))
    : path.resolve(process.cwd(), "kling-output");

  return {
    accessKey,
    secretKey,
    baseUrl: env.KLING_BASE_URL?.trim() || DEFAULT_BASE_URL,
    timeoutMs: Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : 60_000,
    outputDir,
    autoDownload: env.KLING_AUTO_DOWNLOAD === "true",
  };
}

function expandHome(p: string): string {
  return p.startsWith("~") ? path.join(os.homedir(), p.slice(1)) : p;
}
