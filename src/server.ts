import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { AppConfig } from "./config.js";
import { KlingClient } from "./kling/client.js";
import type { ToolContext, ToolModule } from "./tools/_shared.js";

import { registerVideoGenerationTools } from "./tools/video-generation.js";
import { registerTaskTools } from "./tools/tasks.js";
import { registerAccountTools } from "./tools/account.js";
import { registerOmniVideoTools } from "./tools/omni-video.js";
import { registerReferenceVideoTools } from "./tools/reference-video.js";
import { registerMotionControlTools } from "./tools/motion-control.js";
import { registerMultiElementsTools } from "./tools/multi-elements.js";
import { registerVideoEditTools } from "./tools/video-edit.js";
import { registerAvatarLipsyncTools } from "./tools/avatar-lipsync.js";
import { registerAudioTools } from "./tools/audio.js";
import { registerVoiceTools } from "./tools/voices.js";
import { registerImageGenerationTools } from "./tools/image-generation.js";
import { registerImageEditTools } from "./tools/image-edit.js";
import { registerElementTools } from "./tools/elements.js";
import { registerTryOnTools } from "./tools/try-on.js";

export const SERVER_NAME = "mcp-kling";
export const SERVER_VERSION = "6.0.0";

/** Every tool module registered with the server, in display order. */
const MODULES: ToolModule[] = [
  // Video generation
  registerVideoGenerationTools,
  registerOmniVideoTools,
  registerReferenceVideoTools,
  registerMotionControlTools,
  registerMultiElementsTools,
  registerVideoEditTools,
  // Avatar / lip-sync
  registerAvatarLipsyncTools,
  // Audio
  registerAudioTools,
  registerVoiceTools,
  // Image
  registerImageGenerationTools,
  registerImageEditTools,
  registerElementTools,
  // Try-on
  registerTryOnTools,
  // Utility
  registerTaskTools,
  registerAccountTools,
];

export function createServer(config: AppConfig): McpServer {
  const client = new KlingClient({
    accessKey: config.accessKey,
    secretKey: config.secretKey,
    baseUrl: config.baseUrl,
    timeoutMs: config.timeoutMs,
  });
  const ctx: ToolContext = { client, config };

  const server = new McpServer(
    { name: SERVER_NAME, version: SERVER_VERSION },
    {
      capabilities: { tools: {} },
      instructions:
        "Kling AI creative tools. Generation tools return a task_id; call kling_wait_for_task " +
        "(or kling_query_task) with the same `kind` to retrieve the result. Local file paths are " +
        "accepted for media inputs and sent to Kling as Base64; http(s) URLs are passed through. " +
        "Result URLs expire after 30 days.",
    },
  );

  for (const register of MODULES) register(server, ctx);
  return server;
}
