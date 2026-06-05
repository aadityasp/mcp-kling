import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import {
  type ToolContext,
  handler,
  submitTask,
  resolveMediaList,
} from "./_shared.js";
import {
  ASPECT_RATIOS,
  watermarkInfo,
  callbackUrl,
  externalTaskId,
} from "../kling/schemas.js";

const IMAGE_MAX_BYTES = 10 * 1024 * 1024; // 10MB per the multi-image2video spec

// Only kling-v1-6 is valid for the Multi-Image to Video (Reference to Video) endpoint.
const REFERENCE_TO_VIDEO_MODELS = ["kling-v1-6"] as const;
const DEFAULT_REFERENCE_TO_VIDEO_MODEL = "kling-v1-6";

// This endpoint only supports std/pro (no 4k) and durations 5/10 — narrower than
// the shared VIDEO_MODES / VIDEO_DURATIONS fragments, so define them inline.
const REFERENCE_VIDEO_MODES = ["std", "pro"] as const;
const REFERENCE_VIDEO_DURATIONS = ["5", "10"] as const;

/**
 * Reference to Video (a.k.a. Multi-Image to Video).
 *
 * Generates a video from up to 4 reference images (subjects/elements) plus a
 * prompt. Endpoint kind `multi_image_to_video` (POST /v1/videos/multi-image2video).
 * Follows the canonical generation-tool pattern: resolve media, build the body
 * with verbatim Kling field names, then submitTask.
 */
export function registerReferenceVideoTools(server: McpServer, ctx: ToolContext): void {
  server.registerTool(
    "kling_reference_to_video",
    {
      title: "Kling — Reference to Video",
      description:
        "Generate a video from multiple reference images (subjects/elements) plus a text prompt — " +
        "a.k.a. Multi-Image to Video. Provide up to 4 reference images in image_list (each with the " +
        "selected subject; the API does no cropping). Local file paths and file:// URLs are auto-encoded " +
        "to raw Base64; http(s) URLs pass through. Images must be .jpg/.jpeg/.png, ≤10MB, ≥300px, aspect " +
        "1:2.5–2.5:1. Only model kling-v1-6 is supported. mode is std|pro (default std), duration is 5 or 10 " +
        "seconds (default 5). Returns a task_id to poll.",
      inputSchema: {
        image_list: z
          .array(z.string())
          .min(1)
          .max(4)
          .describe(
            "Reference images (1–4). Each item is a URL, local path, or data URI of an image containing the " +
              "selected subject. .jpg/.jpeg/.png, ≤10MB, ≥300px, aspect 1:2.5–2.5:1.",
          ),
        prompt: z
          .string()
          .max(2500)
          .describe("Positive text prompt (required, ≤2500 chars)."),
        model_name: z
          .enum(REFERENCE_TO_VIDEO_MODELS)
          .default(DEFAULT_REFERENCE_TO_VIDEO_MODEL)
          .describe(`Model. Only ${REFERENCE_TO_VIDEO_MODELS.join(", ")} is supported (default).`),
        negative_prompt: z.string().max(2500).optional().describe("What to avoid (≤2500 chars)."),
        mode: z
          .enum(REFERENCE_VIDEO_MODES)
          .optional()
          .describe("std (cost-effective) | pro (higher quality). Default std."),
        duration: z
          .enum(REFERENCE_VIDEO_DURATIONS)
          .optional()
          .describe("Video length in seconds: 5 or 10 (default 5)."),
        aspect_ratio: z.enum(ASPECT_RATIOS).optional().describe("16:9 | 9:16 | 1:1 (default 16:9)."),
        watermark_info: watermarkInfo,
        callback_url: callbackUrl,
        external_task_id: externalTaskId,
      },
      annotations: { title: "Kling — Reference to Video", readOnlyHint: false, openWorldHint: true },
    },
    handler(async (args) => {
      const resolved = await resolveMediaList(args.image_list, { maxBytes: IMAGE_MAX_BYTES });
      const image_list = resolved.map((image) => ({ image }));

      const body: Record<string, unknown> = {
        model_name: args.model_name,
        image_list,
        prompt: args.prompt,
        negative_prompt: args.negative_prompt,
        mode: args.mode,
        duration: args.duration,
        aspect_ratio: args.aspect_ratio,
        watermark_info: args.watermark_info,
        callback_url: args.callback_url,
        external_task_id: args.external_task_id,
      };
      return submitTask(ctx, "multi_image_to_video", body, { label: "reference-to-video" });
    }),
  );
}
