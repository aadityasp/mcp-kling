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
  VIRTUAL_TRYON_MODELS,
  DEFAULT_TRYON_MODEL,
  callbackUrl,
  externalTaskId,
} from "../kling/schemas.js";

const IMAGE_MAX_BYTES = 10 * 1024 * 1024; // 10MB per the try-on spec

/**
 * Virtual try-on (Kolors): place a reference clothing image onto a reference
 * human image and generate a try-on image.
 *
 * Async generation endpoint: returns a task_id to poll. Both images accept a
 * URL, a local file path, or a data URI; local paths/file:// URLs are encoded
 * to bare Base64 (no data: prefix, which Kling rejects).
 */
export function registerTryOnTools(server: McpServer, ctx: ToolContext): void {
  server.registerTool(
    "kling_virtual_try_on",
    {
      title: "Kling — Virtual Try-On",
      description:
        "Generate a virtual try-on image by placing a reference clothing image onto a reference person image " +
        "with Kling's Kolors models. Provide human_image (the person) and cloth_image (the garment). " +
        "Both images must be .jpg/.jpeg/.png, ≤10MB, with width AND height ≥300px. Local file paths and " +
        "file:// URLs auto-encode to bare Base64 (no data: prefix); http(s) URLs pass through. " +
        `Default model ${DEFAULT_TRYON_MODEL}; only kolors-virtual-try-on-v1-5 supports an 'upper + lower' ` +
        "combination garment (a single white-background image merging the two items — other combinations fail). " +
        "Returns a task_id to poll.",
      inputSchema: {
        human_image: z
          .string()
          .describe(
            "Reference person image: URL, local path, or data URI. .jpg/.jpeg/.png, ≤10MB, width & height ≥300px.",
          ),
        cloth_image: z
          .union([z.string(), z.array(z.string()).min(1)])
          .describe(
            "Reference clothing image: URL, local path, or data URI (single garment image, or a white-background " +
              "image merging items). Supports single upper/lower/dress try-on; 'upper + lower' combination only on " +
              "kolors-virtual-try-on-v1-5. .jpg/.jpeg/.png, ≤10MB, min 300px. An array may be passed; the first item is used.",
          ),
        model_name: z
          .enum(VIRTUAL_TRYON_MODELS)
          .default(DEFAULT_TRYON_MODEL)
          .describe(`Model. One of: ${VIRTUAL_TRYON_MODELS.join(", ")}.`),
        callback_url: callbackUrl,
        external_task_id: externalTaskId,
      },
      annotations: { title: "Kling — Virtual Try-On", readOnlyHint: false, openWorldHint: true },
    },
    handler(async (args) => {
      const human_image = await resolveMediaField(args.human_image, { maxBytes: IMAGE_MAX_BYTES });

      let cloth_image: string;
      if (Array.isArray(args.cloth_image)) {
        const resolved = await resolveMediaList(args.cloth_image, { maxBytes: IMAGE_MAX_BYTES });
        const first = resolved[0];
        if (!first) throw new Error("`cloth_image` array must contain at least one image.");
        cloth_image = first;
      } else {
        cloth_image = await resolveMediaField(args.cloth_image, { maxBytes: IMAGE_MAX_BYTES });
      }

      const body: Record<string, unknown> = {
        model_name: args.model_name,
        human_image,
        cloth_image,
        callback_url: args.callback_url,
        external_task_id: args.external_task_id,
      };
      return submitTask(ctx, "virtual_try_on", body, { label: "virtual try-on" });
    }),
  );
}
