import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import {
  type ToolContext,
  handler,
  submitTask,
  resolveMediaField,
} from "./_shared.js";
import { watermarkInfo, callbackUrl, externalTaskId } from "../kling/schemas.js";

const MOTION_CONTROL_MODELS = ["kling-v2-6", "kling-v3"] as const;
const IMAGE_MAX_BYTES = 10 * 1024 * 1024; // 10MB per the reference-image spec
const VIDEO_MAX_BYTES = 100 * 1024 * 1024; // 100MB per the reference-video spec

/**
 * Motion Control: drive a reference image's character with the motions from a
 * reference video to produce a new video. Follows the canonical create-task →
 * poll pattern (see video-generation.ts).
 */
export function registerMotionControlTools(server: McpServer, ctx: ToolContext): void {
  server.registerTool(
    "kling_motion_control",
    {
      title: "Kling — Motion Control",
      description:
        "Generate a controllable-motion video: a character in a reference image (image_url) is animated " +
        "with the motions of a reference video (video_url). Both image_url and video_url are REQUIRED, as " +
        "are character_orientation and mode. character_orientation='image' caps the reference video at 10s; " +
        "'video' allows up to 30s (minimum 3s either way). Optionally introduce a single library element. " +
        "Local file paths and file:// URLs auto-encode to Base64; http(s) URLs pass through. " +
        `Models: ${MOTION_CONTROL_MODELS.join(", ")} (default kling-v2-6). Returns a task_id to poll.`,
      inputSchema: {
        model_name: z
          .enum(MOTION_CONTROL_MODELS)
          .default("kling-v2-6")
          .describe(`Model. One of: ${MOTION_CONTROL_MODELS.join(", ")} (default kling-v2-6).`),
        image_url: z
          .string()
          .describe(
            "Required reference image (URL, local path, or data URI). Characters/background/elements in the " +
              "output follow this image. .jpg/.jpeg/.png, ≤10MB, 300px–65536px, aspect ratio 1:2.5–2.5:1.",
          ),
        video_url: z
          .string()
          .describe(
            "Required reference video (URL, local path, or data URI). The output character's actions follow " +
              "this video. .mp4/.mov, ≤100MB, 340px–3850px. Duration min 3s; max depends on character_orientation " +
              "(image=10s, video=30s). Use a single continuous single-person shot with the character always visible.",
          ),
        prompt: z
          .string()
          .max(2500)
          .optional()
          .describe("Optional text prompt (positive/negative descriptions, scene elements, camera effects). ≤2500 chars."),
        character_orientation: z
          .enum(["image", "video"])
          .describe(
            "Required. Whether the generated character's orientation matches the image or the video. " +
              "'image' requires reference video ≤10s; 'video' allows ≤30s.",
          ),
        mode: z
          .enum(["std", "pro"])
          .describe("Required. std = Standard (cost-effective); pro = Professional (higher quality). Support varies by model."),
        keep_original_sound: z
          .enum(["yes", "no"])
          .optional()
          .describe("Keep the reference video's original sound. Default 'yes'."),
        element_list: z
          .array(
            z.object({
              element_id: z
                .union([z.string(), z.number()])
                .describe("Element ID from the element library. Pass IDs longer than 15 digits as a string to avoid precision loss."),
            }),
          )
          .max(1)
          .optional()
          .describe(
            "Up to ONE reference element (by element_id). When used, the generated orientation can only follow " +
              "the person in the video.",
          ),
        watermark_info: watermarkInfo,
        callback_url: callbackUrl,
        external_task_id: externalTaskId,
      },
      annotations: { title: "Kling — Motion Control", readOnlyHint: false, openWorldHint: true },
    },
    handler(async (args) => {
      const [image_url, video_url] = await Promise.all([
        resolveMediaField(args.image_url, { maxBytes: IMAGE_MAX_BYTES }),
        resolveMediaField(args.video_url, { maxBytes: VIDEO_MAX_BYTES }),
      ]);

      const body: Record<string, unknown> = {
        model_name: args.model_name,
        image_url,
        video_url,
        prompt: args.prompt,
        character_orientation: args.character_orientation,
        mode: args.mode,
        keep_original_sound: args.keep_original_sound,
        element_list: args.element_list,
        watermark_info: args.watermark_info,
        callback_url: args.callback_url,
        external_task_id: args.external_task_id,
      };
      return submitTask(ctx, "motion_control", body, { label: "motion control" });
    }),
  );
}
