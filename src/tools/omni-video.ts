import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import {
  type ToolContext,
  handler,
  submitTask,
  resolveMediaField,
} from "./_shared.js";
import {
  OMNI_VIDEO_MODELS,
  ASPECT_RATIOS,
  VIDEO_DURATIONS,
  VIDEO_MODES,
  multiPromptSchema,
  watermarkInfo,
  callbackUrl,
  externalTaskId,
} from "../kling/schemas.js";

const IMAGE_MAX_BYTES = 10 * 1024 * 1024; // 10MB per the omni-video image spec
const VIDEO_MAX_BYTES = 200 * 1024 * 1024; // 200MB per the omni-video video spec
const DEFAULT_OMNI_VIDEO_MODEL = "kling-video-o1"; // spec default

/**
 * Kling "Video Omni" advanced generation (/v1/videos/omni-video).
 *
 * The Omni models (kling-video-o1, kling-v3-omni) expose one rich endpoint that
 * covers many capabilities, selected by which inputs you provide and by <<<...>>>
 * tokens in the prompt that reference image_N / element_N / video_N:
 *   - text-to-video                (prompt only)
 *   - image / element / subject reference (image_list + element_list)
 *   - transformation / video editing      (video_list with refer_type="base")
 *   - video reference / next-prev shot     (video_list with refer_type="feature")
 *   - start & end frames                   (image_list items with type=first_frame/end_frame)
 *   - single-shot and multi-shot storyboards (multi_shot + multi_prompt)
 *
 * Follows the canonical generation pattern: resolve media args, build a plain
 * body with verbatim Kling field names (undefined keys are stripped by the
 * client), then submitTask(ctx, "omni_video", body).
 */
export function registerOmniVideoTools(server: McpServer, ctx: ToolContext): void {
  server.registerTool(
    "kling_omni_video",
    {
      title: "Kling — Video Omni",
      description:
        "Generate video with Kling's advanced Omni models (kling-video-o1, kling-v3-omni). One endpoint, many " +
        "modes selected by your inputs and by <<<...>>> tokens in the prompt (e.g. <<<image_1>>>, <<<element_1>>>, " +
        "<<<video_1>>>): text-to-video, image/element/subject reference, transformation/video editing " +
        "(video_list refer_type='base'), video reference / next-or-previous shot (refer_type='feature'), " +
        "start & end frames (image_list type=first_frame/end_frame), and single- or multi-shot storyboards. " +
        "Image inputs accept a URL, local path, or data URI (local paths/file:// auto-encode to Base64, ≤10MB, " +
        ".jpg/.jpeg/.png, min 300px, aspect 1:2.5–2.5:1); video inputs should be URLs (MP4/MOV, ≥3s, 720–2160px, " +
        "24–60fps, ≤200MB, max 1). Key constraints: prompt (≤2500 chars) is required unless multi_shot=true with " +
        "shot_type='customize'; when multi_shot=true the top-level prompt is ignored; only end_frame alone is " +
        "unsupported (an end_frame requires a first_frame); when a reference video is present sound must be 'off', " +
        "and with refer_type='base' the duration is fixed to the input video. Default model " +
        `${DEFAULT_OMNI_VIDEO_MODEL}; set model_name explicitly if your account lacks access (error 1103). ` +
        "Returns a task_id to poll.",
      inputSchema: {
        model_name: z
          .enum(OMNI_VIDEO_MODELS)
          .default(DEFAULT_OMNI_VIDEO_MODEL)
          .describe(`Model. One of: ${OMNI_VIDEO_MODELS.join(", ")}. Default ${DEFAULT_OMNI_VIDEO_MODEL}.`),
        prompt: z
          .string()
          .max(2500)
          .optional()
          .describe(
            "Text prompt with positive/negative descriptions (≤2500 chars). Reference inputs with <<<image_N>>>, " +
              "<<<element_N>>>, <<<video_N>>>. Required unless multi_shot=true with shot_type='customize'. Ignored when multi_shot=true.",
          ),
        multi_shot: z
          .boolean()
          .optional()
          .describe(
            "Generate a multi-shot (storyboard) video (default false). When true, prompt is ignored and shot_type is required; when false, shot_type/multi_prompt are ignored.",
          ),
        shot_type: z
          .enum(["customize", "intelligence"])
          .optional()
          .describe(
            "Storyboard method (required when multi_shot=true). 'customize' uses multi_prompt; 'intelligence' uses prompt.",
          ),
        multi_prompt: multiPromptSchema,
        image_list: z
          .array(
            z.object({
              image_url: z
                .string()
                .describe("Reference image: URL, local path, or data URI. .jpg/.jpeg/.png, ≤10MB, min 300px, aspect 1:2.5–2.5:1."),
              type: z
                .enum(["first_frame", "end_frame"])
                .optional()
                .describe(
                  "Frame role: 'first_frame' (start) or 'end_frame' (end). Omit for plain reference images. end_frame requires a first_frame; using frames disables video editing.",
                ),
            }),
          )
          .optional()
          .describe(
            "Reference images for elements/scene/style, or start/end frames. Counts are limited by element type/count and reference-video presence (commonly ≤7, or ≤4 with a video character element or a reference video). kling-video-o1 does not support start&end frames when the array has more than two images.",
          ),
        element_list: z
          .array(
            z.object({
              element_id: z
                .union([z.string(), z.number()])
                .describe("Element ID (long) from your element library."),
            }),
          )
          .optional()
          .describe(
            "Reference elements by ID from the element library (video character elements and/or multi-image elements). Counts depend on element type, reference images, and reference-video presence (e.g. kling-v3-omni supports up to 3 elements with start/start&end frames; a reference video disables video character elements).",
          ),
        video_list: z
          .array(
            z.object({
              video_url: z
                .string()
                .describe("Reference video URL (MP4/MOV, ≥3s, 720–2160px, 24–60fps, ≤200MB)."),
              refer_type: z
                .enum(["feature", "base"])
                .optional()
                .describe(
                  "How to use the video (default 'base'). 'base' = transformation/video editing; 'feature' = video reference (next/previous shot, or style/camera reference).",
                ),
              keep_original_sound: z
                .enum(["yes", "no"])
                .optional()
                .describe("Keep the input video's original sound: 'yes' or 'no'."),
            }),
          )
          .max(1)
          .optional()
          .describe(
            "Reference video (max 1). With a reference video, sound must be 'off'; with refer_type='base' first/end frames cannot be defined and duration aligns to the input video.",
          ),
        sound: z
          .enum(["on", "off"])
          .optional()
          .describe("Generate sound alongside the video (default 'off'). Must be 'off' when a reference video is present."),
        mode: z
          .enum(VIDEO_MODES)
          .optional()
          .describe("Generation mode (default 'pro'). std=720P, pro=1080P, 4k=4K. Support varies by model."),
        aspect_ratio: z
          .enum(ASPECT_RATIOS)
          .optional()
          .describe(
            "16:9 | 9:16 | 1:1. Required when NOT using a first-frame reference or video editing. Not supported for transformation (video editing) or image-to-video without first/last frames.",
          ),
        duration: z
          .enum(VIDEO_DURATIONS)
          .optional()
          .describe(
            "Video duration in seconds (default '5'). Invalid (aligns to the input video) when refer_type='base'. Per-model/mode ranges apply (commonly 3–10s).",
          ),
        watermark_info: watermarkInfo,
        callback_url: callbackUrl,
        external_task_id: externalTaskId,
      },
      annotations: { title: "Kling — Video Omni", readOnlyHint: false, openWorldHint: true },
    },
    handler(async (args) => {
      const isMultiShot = args.multi_shot === true;
      if (isMultiShot) {
        if (!args.shot_type) {
          throw new Error("`shot_type` is required when multi_shot=true ('customize' or 'intelligence').");
        }
        if (args.shot_type === "customize" && !args.multi_prompt?.length) {
          throw new Error("`multi_prompt` is required when multi_shot=true and shot_type='customize'.");
        }
        if (args.shot_type === "intelligence" && !args.prompt) {
          throw new Error("`prompt` is required when multi_shot=true and shot_type='intelligence'.");
        }
      } else if (!args.prompt) {
        throw new Error("`prompt` is required unless multi_shot=true with shot_type='customize'.");
      }

      // Resolve image inputs (URL passthrough / local file -> Base64).
      let image_list = args.image_list;
      if (image_list?.length) {
        image_list = await Promise.all(
          image_list.map(async (item) => ({
            ...item,
            image_url: await resolveMediaField(item.image_url, { maxBytes: IMAGE_MAX_BYTES }),
          })),
        );
      }

      // Resolve video inputs (URLs pass through; local files would encode to Base64).
      let video_list = args.video_list;
      if (video_list?.length) {
        video_list = await Promise.all(
          video_list.map(async (item) => ({
            ...item,
            video_url: await resolveMediaField(item.video_url, { maxBytes: VIDEO_MAX_BYTES }),
          })),
        );
      }

      const body: Record<string, unknown> = {
        model_name: args.model_name,
        prompt: args.prompt,
        multi_shot: args.multi_shot,
        shot_type: args.shot_type,
        multi_prompt: args.multi_prompt,
        image_list,
        element_list: args.element_list,
        video_list,
        sound: args.sound,
        mode: args.mode,
        aspect_ratio: args.aspect_ratio,
        duration: args.duration,
        watermark_info: args.watermark_info,
        callback_url: args.callback_url,
        external_task_id: args.external_task_id,
      };
      return submitTask(ctx, "omni_video", body, { label: "omni video" });
    }),
  );
}
