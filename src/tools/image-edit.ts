import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import {
  type ToolContext,
  handler,
  submitTask,
  text,
  resolveMediaField,
} from "./_shared.js";
import { HELPER_ENDPOINTS } from "../kling/endpoints.js";
import { watermarkInfo, callbackUrl, externalTaskId } from "../kling/schemas.js";

const IMAGE_MAX_BYTES = 10 * 1024 * 1024; // 10MB per the image-edit spec

/** Expansion ratio: [0, 2], multiples of the original image height/width. */
const expansionRatio = z
  .number()
  .min(0)
  .max(2)
  .describe(
    "Expansion ratio [0, 2]: fraction of the original dimension to add on this side " +
      "(height for up/down, width for left/right). Total new-image area must not exceed 3x the original.",
  );

/**
 * Image-edit tools: image outpainting/expansion, AI multi-shot element image
 * generation (async, polled), and synchronous image recognition/segmentation.
 *
 * Follows the canonical generation-tool pattern: declare a Zod raw shape for
 * inputSchema, resolve any media args in the handler, assemble the request body
 * (undefined keys are stripped by the client), then either submitTask(...) for
 * async generation or ctx.client.request(...) for the synchronous helper.
 */
export function registerImageEditTools(server: McpServer, ctx: ToolContext): void {
  server.registerTool(
    "kling_extend_image",
    {
      title: "Kling — Extend / Expand Image (Outpainting)",
      description:
        "Outpaint (expand) an image outward in any direction using Kling AI. Provide the source image " +
        "plus four independent expansion ratios (up/down/left/right), each in [0, 2] as a fraction of the " +
        "original height (up/down) or width (left/right); the combined result area must not exceed 3x the " +
        "original. Source image: .jpg/.jpeg/.png, ≤10MB, ≥300px per side, aspect ratio 1:2.5–2.5:1. " +
        "Local file paths and file:// URLs auto-encode to Base64; http(s) URLs pass through. Returns a " +
        "task_id to poll.",
      inputSchema: {
        image: z
          .string()
          .describe(
            "Reference image to expand: URL, local path, or data URI. .jpg/.jpeg/.png, ≤10MB, " +
              "≥300px per side, aspect ratio 1:2.5–2.5:1.",
          ),
        up_expansion_ratio: expansionRatio,
        down_expansion_ratio: expansionRatio,
        left_expansion_ratio: expansionRatio,
        right_expansion_ratio: expansionRatio,
        prompt: z.string().max(2500).optional().describe("Positive text prompt for the expanded regions (≤2500 chars)."),
        n: z
          .number()
          .int()
          .min(1)
          .max(9)
          .optional()
          .describe("Number of generated images, range [1, 9] (default 1)."),
        watermark_info: watermarkInfo,
        callback_url: callbackUrl,
        external_task_id: externalTaskId,
      },
      annotations: { title: "Kling — Extend / Expand Image (Outpainting)", readOnlyHint: false, openWorldHint: true },
    },
    handler(async (args) => {
      const image = await resolveMediaField(args.image, { maxBytes: IMAGE_MAX_BYTES });
      const body: Record<string, unknown> = {
        image,
        up_expansion_ratio: args.up_expansion_ratio,
        down_expansion_ratio: args.down_expansion_ratio,
        left_expansion_ratio: args.left_expansion_ratio,
        right_expansion_ratio: args.right_expansion_ratio,
        prompt: args.prompt,
        n: args.n,
        watermark_info: args.watermark_info,
        callback_url: args.callback_url,
        external_task_id: args.external_task_id,
      };
      return submitTask(ctx, "image_expand", body, { label: "image expansion" });
    }),
  );

  server.registerTool(
    "kling_ai_multi_shot",
    {
      title: "Kling — AI Multi-Shot",
      description:
        "Generate a multi-shot / multi-angle image set for an element from a single frontal reference image. " +
        "The result is a set of generated images (each entry exposes url_1/url_2/url_3). Frontal image: " +
        ".jpg/.jpeg/.png, ≤10MB, ≥300px per side, aspect ratio 1:2.5–2.5:1. Local file paths and file:// URLs " +
        "auto-encode to Base64; http(s) URLs pass through. Returns a task_id to poll.",
      inputSchema: {
        element_frontal_image: z
          .string()
          .describe(
            "Frontal reference image of the element: URL, local path, or data URI. .jpg/.jpeg/.png, ≤10MB, " +
              "≥300px per side, aspect ratio 1:2.5–2.5:1.",
          ),
        callback_url: callbackUrl,
        external_task_id: externalTaskId,
      },
      annotations: { title: "Kling — AI Multi-Shot", readOnlyHint: false, openWorldHint: true },
    },
    handler(async (args) => {
      const element_frontal_image = await resolveMediaField(args.element_frontal_image, { maxBytes: IMAGE_MAX_BYTES });
      const body: Record<string, unknown> = {
        element_frontal_image,
        callback_url: args.callback_url,
        external_task_id: args.external_task_id,
      };
      return submitTask(ctx, "ai_multi_shot", body, { label: "AI multi-shot" });
    }),
  );

  server.registerTool(
    "kling_image_recognize",
    {
      title: "Kling — Image Recognize (Segmentation)",
      description:
        "Synchronously recognize and segment an image into subject (object_seg), face-with-hair (head_seg), " +
        "face-without-hair (face_seg), and clothing (cloth_seg). Each result reports whether that subject was " +
        "found (is_contain) and a segmentation image URL when present. Input image: .jpg/.jpeg/.png, ≤10MB, " +
        "≥300px per side, aspect ratio 1:2.5–2.5:1. Local file paths and file:// URLs auto-encode to Base64; " +
        "http(s) URLs pass through. This returns results immediately (no task_id / polling). Result URLs expire " +
        "after 30 days.",
      inputSchema: {
        image: z
          .string()
          .describe(
            "Image to recognize: URL, local path, or data URI. .jpg/.jpeg/.png, ≤10MB, ≥300px per side, " +
              "aspect ratio 1:2.5–2.5:1.",
          ),
      },
      annotations: { title: "Kling — Image Recognize (Segmentation)", readOnlyHint: true, openWorldHint: true },
    },
    handler(async (args) => {
      const image = await resolveMediaField(args.image, { maxBytes: IMAGE_MAX_BYTES });
      const body: Record<string, unknown> = { image };
      const data = await ctx.client.request("POST", HELPER_ENDPOINTS.image_recognize, { body });
      return text(JSON.stringify(data, null, 2));
    }),
  );
}
