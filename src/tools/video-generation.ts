import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import {
  type ToolContext,
  handler,
  submitTask,
  resolveMediaField,
} from "./_shared.js";
import {
  TEXT_TO_VIDEO_MODELS,
  IMAGE_TO_VIDEO_MODELS,
  DEFAULT_TEXT_TO_VIDEO_MODEL,
  DEFAULT_IMAGE_TO_VIDEO_MODEL,
  ASPECT_RATIOS,
  VIDEO_DURATIONS,
  VIDEO_MODES,
  cameraControlSchema,
  multiPromptSchema,
  watermarkInfo,
  callbackUrl,
  externalTaskId,
  cfgScale,
} from "../kling/schemas.js";

const IMAGE_MAX_BYTES = 10 * 1024 * 1024; // 10MB per the image2video spec

/**
 * Core video generation: text-to-video and image-to-video.
 *
 * This module is the canonical template for every other generation tool:
 *   1. Declare `inputSchema` as a Zod raw shape (object of fields).
 *   2. In the handler, resolve any media args, assemble the request body
 *      (omit undefined), then call `submitTask(ctx, kind, body)`.
 */
export function registerVideoGenerationTools(server: McpServer, ctx: ToolContext): void {
  server.registerTool(
    "kling_text_to_video",
    {
      title: "Kling — Text to Video",
      description:
        "Generate a video from a text prompt with Kling AI. Supports single-shot and multi-shot " +
        "(storyboard) generation, camera control, and durations 3–15s depending on model/mode. " +
        `Default model ${DEFAULT_TEXT_TO_VIDEO_MODEL}; set model_name explicitly if your account lacks ` +
        "access to a given model (error 1103). Returns a task_id to poll.",
      inputSchema: {
        prompt: z
          .string()
          .max(2500)
          .optional()
          .describe("Text prompt (≤2500 chars). Required unless multi_shot=true with shot_type='customize'."),
        model_name: z
          .enum(TEXT_TO_VIDEO_MODELS)
          .default(DEFAULT_TEXT_TO_VIDEO_MODEL)
          .describe(`Model. One of: ${TEXT_TO_VIDEO_MODELS.join(", ")}.`),
        negative_prompt: z.string().max(2500).optional().describe("What to avoid (≤2500 chars)."),
        mode: z.enum(VIDEO_MODES).optional().describe("std | pro | 4k (varies by model)."),
        aspect_ratio: z.enum(ASPECT_RATIOS).optional().describe("16:9 | 9:16 | 1:1 (default 16:9)."),
        duration: z.enum(VIDEO_DURATIONS).optional().describe("Seconds (default 5). 3–15 varies by model/mode."),
        cfg_scale: cfgScale,
        sound: z.enum(["on", "off"]).optional().describe("Enable generated audio. Must be 'on' to use a voice."),
        multi_shot: z.boolean().optional().describe("Enable multi-shot/storyboard generation."),
        shot_type: z
          .enum(["customize", "intelligence"])
          .optional()
          .describe("Required when multi_shot=true. 'customize' uses multi_prompt; 'intelligence' uses prompt."),
        multi_prompt: multiPromptSchema,
        camera_control: cameraControlSchema,
        watermark_info: watermarkInfo,
        callback_url: callbackUrl,
        external_task_id: externalTaskId,
      },
      annotations: { title: "Kling — Text to Video", readOnlyHint: false, openWorldHint: true },
    },
    handler(async (args) => {
      const body: Record<string, unknown> = {
        model_name: args.model_name,
        prompt: args.prompt,
        negative_prompt: args.negative_prompt,
        mode: args.mode,
        aspect_ratio: args.aspect_ratio,
        duration: args.duration,
        cfg_scale: args.cfg_scale,
        sound: args.sound,
        multi_shot: args.multi_shot,
        shot_type: args.shot_type,
        multi_prompt: args.multi_prompt,
        camera_control: args.camera_control,
        watermark_info: args.watermark_info,
        callback_url: args.callback_url,
        external_task_id: args.external_task_id,
      };
      return submitTask(ctx, "text_to_video", body, { label: "text-to-video" });
    }),
  );

  server.registerTool(
    "kling_image_to_video",
    {
      title: "Kling — Image to Video",
      description:
        "Animate an image into a video. Provide a start image, an end image (image_tail), or both. " +
        "Supports motion-brush masks (static_mask / dynamic_masks with trajectories), camera control, " +
        "reference elements and voices. image/image_tail/masks/camera_control have mutual-exclusion rules " +
        "(see field notes). Local file paths and file:// URLs are auto-encoded to Base64; http(s) URLs pass " +
        `through. Default model ${DEFAULT_IMAGE_TO_VIDEO_MODEL}. Returns a task_id to poll.`,
      inputSchema: {
        image: z
          .string()
          .optional()
          .describe(
            "Start frame: URL, local path, or data URI. .jpg/.jpeg/.png, ≤10MB, min 300px, aspect 1:2.5–2.5:1. " +
              "At least one of image / image_tail is required.",
          ),
        image_tail: z
          .string()
          .optional()
          .describe(
            "End frame (URL/path/data URI). Mutually exclusive with masks and camera_control. " +
              "At least one of image / image_tail is required.",
          ),
        prompt: z.string().max(2500).optional().describe("Motion/scene prompt (≤2500 chars)."),
        model_name: z
          .enum(IMAGE_TO_VIDEO_MODELS)
          .default(DEFAULT_IMAGE_TO_VIDEO_MODEL)
          .describe(`Model. One of: ${IMAGE_TO_VIDEO_MODELS.join(", ")}.`),
        negative_prompt: z.string().max(2500).optional(),
        mode: z.enum(VIDEO_MODES).optional().describe("std | pro | 4k (varies by model)."),
        duration: z.enum(VIDEO_DURATIONS).optional().describe("Seconds (default 5)."),
        cfg_scale: cfgScale,
        sound: z.enum(["on", "off"]).optional(),
        static_mask: z
          .string()
          .optional()
          .describe("Motion-brush static mask (URL/path). Must match input image aspect ratio. Excl. with image_tail/camera_control."),
        dynamic_masks: z
          .array(
            z.object({
              mask: z.string().describe("Mask image (URL/path), same resolution as static_mask, matching input aspect."),
              trajectories: z
                .array(z.object({ x: z.number().int(), y: z.number().int() }))
                .min(2)
                .max(77)
                .describe("Motion path: 2–77 points (for a 5s video)."),
            }),
          )
          .max(6)
          .optional()
          .describe("Up to 6 dynamic motion-brush masks. Excl. with image_tail/camera_control."),
        camera_control: cameraControlSchema,
        element_list: z
          .array(z.object({ element_id: z.union([z.string(), z.number()]) }))
          .max(3)
          .optional()
          .describe("Up to 3 reference elements (element_id). Mutually exclusive with voice_list."),
        voice_list: z
          .array(z.object({ voice_id: z.string() }))
          .max(2)
          .optional()
          .describe("Up to 2 voices (voice_id). Mutually exclusive with element_list. Set sound='on'."),
        multi_shot: z.boolean().optional(),
        shot_type: z.enum(["customize", "intelligence"]).optional(),
        multi_prompt: multiPromptSchema,
        watermark_info: watermarkInfo,
        callback_url: callbackUrl,
        external_task_id: externalTaskId,
      },
      annotations: { title: "Kling — Image to Video", readOnlyHint: false, openWorldHint: true },
    },
    handler(async (args) => {
      if (!args.image && !args.image_tail) {
        throw new Error("Provide at least one of `image` or `image_tail`.");
      }
      const [image, image_tail, static_mask] = await Promise.all([
        args.image ? resolveMediaField(args.image, { maxBytes: IMAGE_MAX_BYTES }) : Promise.resolve(undefined),
        args.image_tail ? resolveMediaField(args.image_tail, { maxBytes: IMAGE_MAX_BYTES }) : Promise.resolve(undefined),
        args.static_mask ? resolveMediaField(args.static_mask, { maxBytes: IMAGE_MAX_BYTES }) : Promise.resolve(undefined),
      ]);

      let dynamic_masks = args.dynamic_masks;
      if (dynamic_masks?.length) {
        dynamic_masks = await Promise.all(
          dynamic_masks.map(async (dm) => ({
            ...dm,
            mask: await resolveMediaField(dm.mask, { maxBytes: IMAGE_MAX_BYTES }),
          })),
        );
      }

      const body: Record<string, unknown> = {
        model_name: args.model_name,
        image,
        image_tail,
        prompt: args.prompt,
        negative_prompt: args.negative_prompt,
        mode: args.mode,
        duration: args.duration,
        cfg_scale: args.cfg_scale,
        sound: args.sound,
        static_mask,
        dynamic_masks,
        camera_control: args.camera_control,
        element_list: args.element_list,
        voice_list: args.voice_list,
        multi_shot: args.multi_shot,
        shot_type: args.shot_type,
        multi_prompt: args.multi_prompt,
        watermark_info: args.watermark_info,
        callback_url: args.callback_url,
        external_task_id: args.external_task_id,
      };
      return submitTask(ctx, "image_to_video", body, { label: "image-to-video" });
    }),
  );
}
