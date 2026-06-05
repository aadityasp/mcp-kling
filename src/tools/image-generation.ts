import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import {
  type ToolContext,
  handler,
  submitTask,
  resolveMediaField,
  resolveMediaList,
} from "./_shared.js";
import {
  IMAGE_MODELS,
  DEFAULT_IMAGE_MODEL,
  OMNI_IMAGE_MODELS,
  watermarkInfo,
  callbackUrl,
  externalTaskId,
} from "../kling/schemas.js";

const IMAGE_MAX_BYTES = 10 * 1024 * 1024; // 10MB per the image spec

// Image endpoints accept a wider aspect-ratio set than the video ASPECT_RATIOS
// fragment (which is only 16:9 / 9:16 / 1:1), so declare them verbatim here.
const IMAGE_ASPECT_RATIOS = ["16:9", "9:16", "1:1", "4:3", "3:4", "3:2", "2:3", "21:9"] as const;
const OMNI_ASPECT_RATIOS = ["16:9", "9:16", "1:1", "4:3", "3:4", "3:2", "2:3", "21:9", "auto"] as const;

const MULTI_IMAGE_TO_IMAGE_MODELS = ["kling-v2", "kling-v2-1"] as const;
const DEFAULT_MULTI_IMAGE_MODEL = "kling-v2-1";

const IMAGE_RESOLUTIONS = ["1k", "2k"] as const;
const OMNI_RESOLUTIONS = ["1k", "2k", "4k"] as const;

const SERIES_AMOUNTS = ["2", "3", "4", "5", "6", "7", "8", "9", "auto"] as const;

/**
 * Image generation tools: text→image / image→image, Omni multi-reference
 * image generation, and reference-to-image (subject/scene/style).
 *
 * Each tool mirrors the video-generation template: declare an inputSchema raw
 * shape, resolve any media args in the handler, assemble the request body
 * (omitting undefined), then submit the async task via submitTask(...).
 *
 * Media inputs accept http(s) URLs, local file paths, and data URIs; local
 * paths/file:// URLs are auto-encoded to bare Base64 (no data: prefix).
 */
export function registerImageGenerationTools(server: McpServer, ctx: ToolContext): void {
  // ── Text-to-Image / Image-to-Image ──────────────────────────────────
  server.registerTool(
    "kling_image_generation",
    {
      title: "Kling — Image Generation",
      description:
        "Generate images from a text prompt (text-to-image), optionally guided by a single reference " +
        "image (image-to-image). Supports negative prompts, reference-element IDs, resolution (1k/2k), " +
        "n=1–9 images, and a wide aspect-ratio set. Constraints: prompt ≤2500 chars; when `image` is " +
        "supplied, negative_prompt is NOT supported and `image_reference` is required for kling-v1-5; " +
        "image_fidelity only applies to kling-v1/kling-v1-5; human_fidelity only to kling-v1-5 with " +
        "image_reference='subject'; element_list + reference-image counts must sum to ≤10. Reference " +
        "images: .jpg/.jpeg/.png, ≤10MB, min 300px, aspect 1:2.5–2.5:1. Local file paths and data URIs " +
        `auto-encode to Base64; http(s) URLs pass through. Default model ${DEFAULT_IMAGE_MODEL}. ` +
        "Returns a task_id to poll.",
      inputSchema: {
        prompt: z.string().max(2500).describe("Positive text prompt (≤2500 chars). Required."),
        model_name: z
          .enum(IMAGE_MODELS)
          .default(DEFAULT_IMAGE_MODEL)
          .describe(`Model. One of: ${IMAGE_MODELS.join(", ")}.`),
        negative_prompt: z
          .string()
          .max(2500)
          .optional()
          .describe("What to avoid (≤2500 chars). NOT supported in image-to-image (when `image` is set)."),
        image: z
          .string()
          .optional()
          .describe(
            "Optional reference image (URL / local path / data URI). .jpg/.jpeg/.png, ≤10MB, min 300px, " +
              "aspect 1:2.5–2.5:1. Required when image_reference is set.",
          ),
        image_reference: z
          .enum(["subject", "face"])
          .optional()
          .describe(
            "Reference type: 'subject' = character feature reference; 'face' = character appearance reference " +
              "(image must contain only one face). Required for kling-v1-5 when `image` is set.",
          ),
        image_fidelity: z
          .number()
          .min(0)
          .max(1)
          .optional()
          .describe("Reference intensity 0–1 (default 0.5). Only kling-v1 / kling-v1-5 support this."),
        human_fidelity: z
          .number()
          .min(0)
          .max(1)
          .optional()
          .describe(
            "Facial reference intensity 0–1 (default 0.45). Only kling-v1-5, and only when image_reference='subject'.",
          ),
        element_list: z
          .array(z.object({ element_id: z.union([z.string(), z.number()]) }))
          .optional()
          .describe(
            "Reference elements by element-library ID. element_list + reference-image counts must sum to ≤10.",
          ),
        resolution: z
          .enum(IMAGE_RESOLUTIONS)
          .optional()
          .describe("Output resolution (default 1k). 1k = standard, 2k = high-res. Support varies by model."),
        n: z.number().int().min(1).max(9).optional().describe("Number of images to generate, 1–9 (default 1)."),
        aspect_ratio: z
          .enum(IMAGE_ASPECT_RATIOS)
          .optional()
          .describe(`Aspect ratio (default 16:9). One of: ${IMAGE_ASPECT_RATIOS.join(", ")}. Support varies by model.`),
        watermark_info: watermarkInfo,
        callback_url: callbackUrl,
        external_task_id: externalTaskId,
      },
      annotations: { title: "Kling — Image Generation", readOnlyHint: false, openWorldHint: true },
    },
    handler(async (args) => {
      const image = args.image
        ? await resolveMediaField(args.image, { maxBytes: IMAGE_MAX_BYTES })
        : undefined;

      const body: Record<string, unknown> = {
        model_name: args.model_name,
        prompt: args.prompt,
        negative_prompt: args.negative_prompt,
        image,
        image_reference: args.image_reference,
        image_fidelity: args.image_fidelity,
        human_fidelity: args.human_fidelity,
        element_list: args.element_list,
        resolution: args.resolution,
        n: args.n,
        aspect_ratio: args.aspect_ratio,
        watermark_info: args.watermark_info,
        callback_url: args.callback_url,
        external_task_id: args.external_task_id,
      };
      return submitTask(ctx, "image_generation", body, { label: "image-generation" });
    }),
  );

  // ── Omni-Image (multi-reference image generation) ────────────────────
  server.registerTool(
    "kling_omni_image",
    {
      title: "Kling — Omni Image",
      description:
        "Generate images from a text prompt plus multiple reference images and/or reference-element IDs " +
        "using Kling's Omni image models. Reference images in the prompt via <<<image_1>>>-style " +
        "placeholders. Supports single-image output (result_type='single', n=1–9) or a series " +
        "(result_type='series', series_amount 2–9 or 'auto'); resolution 1k/2k/4k; aspect_ratio incl. " +
        "'auto'. Constraints: prompt ≤2500 chars; image_list + element_list counts must sum to ≤10; " +
        "n is ignored when result_type='series', series_amount is ignored when result_type='single'. " +
        "Reference images: .jpg/.jpeg/.png, ≤10MB, min 300px, aspect 1:2.5–2.5:1. Local paths and data " +
        `URIs auto-encode to Base64; http(s) URLs pass through. Default model ${OMNI_IMAGE_MODELS[0]}. ` +
        "Returns a task_id to poll.",
      inputSchema: {
        prompt: z
          .string()
          .max(2500)
          .describe(
            "Text prompt (≤2500 chars); may include positive and negative descriptions. Reference images " +
              "with <<<image_1>>>-style placeholders. Required.",
          ),
        model_name: z
          .enum(OMNI_IMAGE_MODELS)
          .default(OMNI_IMAGE_MODELS[0])
          .describe(`Model. One of: ${OMNI_IMAGE_MODELS.join(", ")} (default ${OMNI_IMAGE_MODELS[0]}).`),
        image_list: z
          .array(z.string())
          .optional()
          .describe(
            "Reference images (URLs / local paths / data URIs). .jpg/.jpeg/.png, ≤10MB, min 300px, aspect " +
              "1:2.5–2.5:1. image_list + element_list counts must sum to ≤10.",
          ),
        element_list: z
          .array(z.object({ element_id: z.union([z.string(), z.number()]) }))
          .optional()
          .describe("Reference elements by element-library ID. image_list + element_list counts must sum to ≤10."),
        resolution: z
          .enum(OMNI_RESOLUTIONS)
          .optional()
          .describe("Output resolution (default 1k). 1k / 2k / 4k. Support varies by model."),
        result_type: z
          .enum(["single", "series"])
          .optional()
          .describe("'single' (default) generates n images; 'series' generates a related image series."),
        n: z
          .number()
          .int()
          .min(1)
          .max(9)
          .optional()
          .describe("Number of images, 1–9 (default 1). Ignored when result_type='series'."),
        series_amount: z
          .enum(SERIES_AMOUNTS)
          .optional()
          .describe(
            "Images in a series (default 4): '2'–'9' or 'auto' (auto picks count by input). Ignored when " +
              "result_type='single'.",
          ),
        aspect_ratio: z
          .enum(OMNI_ASPECT_RATIOS)
          .optional()
          .describe(
            `Aspect ratio (default auto). One of: ${OMNI_ASPECT_RATIOS.join(", ")}; 'auto' picks by input. ` +
              "Support varies by model.",
          ),
        watermark_info: watermarkInfo,
        callback_url: callbackUrl,
        external_task_id: externalTaskId,
      },
      annotations: { title: "Kling — Omni Image", readOnlyHint: false, openWorldHint: true },
    },
    handler(async (args) => {
      let image_list: Array<{ image: string }> | undefined;
      if (args.image_list?.length) {
        const resolved = await resolveMediaList(args.image_list, { maxBytes: IMAGE_MAX_BYTES });
        image_list = resolved.map((image) => ({ image }));
      }

      const body: Record<string, unknown> = {
        model_name: args.model_name,
        prompt: args.prompt,
        image_list,
        element_list: args.element_list,
        resolution: args.resolution,
        result_type: args.result_type,
        n: args.n,
        series_amount: args.series_amount,
        aspect_ratio: args.aspect_ratio,
        watermark_info: args.watermark_info,
        callback_url: args.callback_url,
        external_task_id: args.external_task_id,
      };
      return submitTask(ctx, "omni_image", body, { label: "omni-image" });
    }),
  );

  // ── Multi-Image to Image (reference-to-image: subject/scene/style) ───
  server.registerTool(
    "kling_reference_to_image",
    {
      title: "Kling — Reference to Image",
      description:
        "Generate images from multiple reference images: 1–4 subject images plus optional scene and style " +
        "references. The API does NOT crop — pre-crop subjects before uploading. Supports an optional " +
        "prompt (≤2500 chars), n=1–9, and a wide aspect-ratio set. Reference images: .jpg/.jpeg/.png, " +
        "≤10MB, min 300px (width and height), aspect 1:2.5–2.5:1. Local file paths and data URIs " +
        `auto-encode to Base64; http(s) URLs pass through. Default model ${DEFAULT_MULTI_IMAGE_MODEL}. ` +
        "Returns a task_id to poll.",
      inputSchema: {
        subject_image_list: z
          .array(z.string())
          .min(1)
          .max(4)
          .describe(
            "Subject reference images (1–4; URLs / local paths / data URIs). Pre-crop subjects — the API " +
              "does not crop. .jpg/.jpeg/.png, ≤10MB, min 300px, aspect 1:2.5–2.5:1. Required.",
          ),
        model_name: z
          .enum(MULTI_IMAGE_TO_IMAGE_MODELS)
          .default(DEFAULT_MULTI_IMAGE_MODEL)
          .describe(`Model. One of: ${MULTI_IMAGE_TO_IMAGE_MODELS.join(", ")} (default ${DEFAULT_MULTI_IMAGE_MODEL}).`),
        prompt: z.string().max(2500).optional().describe("Optional positive text prompt (≤2500 chars)."),
        negative_prompt: z.string().max(2500).optional().describe("Optional negative text prompt (≤2500 chars)."),
        scene_image: z
          .string()
          .optional()
          .describe("Optional scene reference image (URL / local path / data URI). Same format limits as subjects."),
        style_image: z
          .string()
          .optional()
          .describe("Optional style reference image (URL / local path / data URI). Same format limits as subjects."),
        n: z.number().int().min(1).max(9).optional().describe("Number of images to generate, 1–9 (default 1)."),
        aspect_ratio: z
          .enum(IMAGE_ASPECT_RATIOS)
          .optional()
          .describe(`Aspect ratio (default 16:9). One of: ${IMAGE_ASPECT_RATIOS.join(", ")}. Support varies by model.`),
        watermark_info: watermarkInfo,
        callback_url: callbackUrl,
        external_task_id: externalTaskId,
      },
      annotations: { title: "Kling — Reference to Image", readOnlyHint: false, openWorldHint: true },
    },
    handler(async (args) => {
      if (!args.subject_image_list?.length) {
        throw new Error("Provide at least one subject image in `subject_image_list`.");
      }

      const [subjects, scene_image, style_image] = await Promise.all([
        resolveMediaList(args.subject_image_list, { maxBytes: IMAGE_MAX_BYTES }),
        args.scene_image
          ? resolveMediaField(args.scene_image, { maxBytes: IMAGE_MAX_BYTES })
          : Promise.resolve(undefined),
        args.style_image
          ? resolveMediaField(args.style_image, { maxBytes: IMAGE_MAX_BYTES })
          : Promise.resolve(undefined),
      ]);

      const subject_image_list = subjects.map((subject_image) => ({ subject_image }));

      const body: Record<string, unknown> = {
        model_name: args.model_name,
        prompt: args.prompt,
        negative_prompt: args.negative_prompt,
        subject_image_list,
        scene_image,
        style_image,
        n: args.n,
        aspect_ratio: args.aspect_ratio,
        watermark_info: args.watermark_info,
        callback_url: args.callback_url,
        external_task_id: args.external_task_id,
      };
      return submitTask(ctx, "multi_image_to_image", body, { label: "reference-to-image" });
    }),
  );
}
