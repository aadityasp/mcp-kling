import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import {
  type ToolContext,
  handler,
  submitTask,
  text,
  resolveMediaField,
  resolveMediaList,
} from "./_shared.js";
import { HELPER_ENDPOINTS } from "../kling/endpoints.js";
import { pageNum, pageSize, callbackUrl, externalTaskId } from "../kling/schemas.js";

const IMAGE_MAX_BYTES = 10 * 1024 * 1024; // 10MB per the element image spec
const VIDEO_MAX_BYTES = 200 * 1024 * 1024; // 200MB per the element video spec

// Subject tags (o_101..o_108) per the Create Custom Element spec.
const ELEMENT_TAG_IDS = [
  "o_101", // Hottest
  "o_102", // Character
  "o_103", // Animal
  "o_104", // Item
  "o_105", // Costume
  "o_106", // Scene
  "o_107", // Effect
  "o_108", // Others
] as const;

/**
 * Reusable custom elements (characters / objects) plus preset element browsing
 * and deletion.
 *
 *   1. kling_create_custom_element — async create (poll the returned task_id).
 *   2. kling_list_elements         — synchronous GET of preset elements.
 *   3. kling_delete_element        — synchronous POST to remove a custom element.
 */
export function registerElementTools(server: McpServer, ctx: ToolContext): void {
  server.registerTool(
    "kling_create_custom_element",
    {
      title: "Kling — Create Custom Element",
      description:
        "Create a reusable element (character / object) from reference media, returning a task_id to poll. " +
        "Two modes via reference_type: 'image_refer' defines the element from a frontal image plus 1–3 extra " +
        "angle/close-up images (provide frontal_image + refer_images); 'video_refer' defines a realistic " +
        "humanoid from a single reference video (provide refer_video, .mp4/.mov, 3–8s, 1080p, 16:9 or 9:16, " +
        "≤200MB, kling-video-o3+ only; a video with human voice also triggers voice customization). " +
        "element_image_list is required for image_refer and element_video_list for video_refer (mutually " +
        "exclusive). Images: .jpg/.jpeg/.png, ≤10MB, ≥300px, aspect 1:2.5–2.5:1. Local file paths and " +
        "file:// URLs auto-encode to Base64; http(s) URLs pass through. Returns a task_id to poll.",
      inputSchema: {
        element_name: z
          .string()
          .max(20)
          .describe("Element name (≤20 characters). Required."),
        element_description: z
          .string()
          .max(100)
          .describe("Element description (≤100 characters). Required."),
        reference_type: z
          .enum(["image_refer", "video_refer"])
          .describe(
            "Reference method. 'image_refer' = multi-image element (uses frontal_image + refer_images); " +
              "'video_refer' = video character element (uses refer_video, realistic humanoid only).",
          ),
        frontal_image: z
          .string()
          .optional()
          .describe(
            "Frontal reference image (URL, local path, or Base64). Required when reference_type='image_refer'. " +
              ".jpg/.jpeg/.png, ≤10MB, ≥300px, aspect 1:2.5–2.5:1.",
          ),
        refer_images: z
          .array(z.string())
          .min(1)
          .max(3)
          .optional()
          .describe(
            "1–3 additional reference images (URLs/paths/Base64) from other angles or close-ups. " +
              "Used with reference_type='image_refer'. Same format/size constraints as frontal_image.",
          ),
        refer_video: z
          .string()
          .optional()
          .describe(
            "Single reference video (URL, local path, or Base64). Required when reference_type='video_refer'. " +
              ".mp4/.mov, 3–8s, 1080p, aspect 16:9 or 9:16, ≤200MB.",
          ),
        element_voice_id: z
          .string()
          .optional()
          .describe(
            "Voice ID to bind to this element (from the voice library). Only character/humanoid image elements " +
              "support voice binding. Omit to leave the element unbound.",
          ),
        tag_list: z
          .array(z.object({ tag_id: z.enum(ELEMENT_TAG_IDS) }))
          .optional()
          .describe(
            "Subject tags. tag_id values: o_101 Hottest, o_102 Character, o_103 Animal, o_104 Item, " +
              "o_105 Costume, o_106 Scene, o_107 Effect, o_108 Others.",
          ),
        callback_url: callbackUrl,
        external_task_id: externalTaskId,
      },
      annotations: { title: "Kling — Create Custom Element", readOnlyHint: false, openWorldHint: true },
    },
    handler(async (args) => {
      let element_image_list: Record<string, unknown> | undefined;
      let element_video_list: Record<string, unknown> | undefined;

      if (args.reference_type === "image_refer") {
        if (!args.frontal_image) {
          throw new Error("`frontal_image` is required when reference_type='image_refer'.");
        }
        if (!args.refer_images?.length) {
          throw new Error("Provide 1–3 `refer_images` when reference_type='image_refer'.");
        }
        const [frontal_image, refer_images] = await Promise.all([
          resolveMediaField(args.frontal_image, { maxBytes: IMAGE_MAX_BYTES }),
          resolveMediaList(args.refer_images, { maxBytes: IMAGE_MAX_BYTES }),
        ]);
        element_image_list = {
          frontal_image,
          refer_images: refer_images.map((image_url) => ({ image_url })),
        };
      } else {
        if (!args.refer_video) {
          throw new Error("`refer_video` is required when reference_type='video_refer'.");
        }
        const video_url = await resolveMediaField(args.refer_video, { maxBytes: VIDEO_MAX_BYTES });
        element_video_list = { refer_videos: [{ video_url }] };
      }

      const body: Record<string, unknown> = {
        element_name: args.element_name,
        element_description: args.element_description,
        reference_type: args.reference_type,
        element_image_list,
        element_video_list,
        element_voice_id: args.element_voice_id,
        tag_list: args.tag_list,
        callback_url: args.callback_url,
        external_task_id: args.external_task_id,
      };
      return submitTask(ctx, "custom_element", body, { label: "custom element" });
    }),
  );

  server.registerTool(
    "kling_list_elements",
    {
      title: "Kling — List Preset Elements",
      description:
        "List Kling's preset (official) elements, paginated. Read-only synchronous call (no polling). " +
        "Returns each element's element_id, name, description, reference_type, tags, and status.",
      inputSchema: {
        pageNum,
        pageSize,
      },
      annotations: { title: "Kling — List Preset Elements", readOnlyHint: true, openWorldHint: true },
    },
    handler(async (args) => {
      const data = await ctx.client.get(HELPER_ENDPOINTS.presets_elements, {
        pageNum: args.pageNum,
        pageSize: args.pageSize,
      });
      return text(JSON.stringify(data, null, 2));
    }),
  );

  server.registerTool(
    "kling_delete_element",
    {
      title: "Kling — Delete Custom Element",
      description:
        "Delete a custom element by its element_id. Synchronous call (no polling). Only custom elements can " +
        "be deleted — preset/official elements cannot.",
      inputSchema: {
        element_id: z
          .string()
          .describe("ID of the custom element to delete. Required."),
      },
      annotations: { title: "Kling — Delete Custom Element", readOnlyHint: false, openWorldHint: true },
    },
    handler(async (args) => {
      const body = { element_id: args.element_id };
      const data = await ctx.client.request("POST", HELPER_ENDPOINTS.delete_elements, { body });
      return text(JSON.stringify(data, null, 2));
    }),
  );
}
