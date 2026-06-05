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
import { watermarkInfo, callbackUrl, externalTaskId } from "../kling/schemas.js";

const IMAGE_MAX_BYTES = 10 * 1024 * 1024; // 10MB per the multi-elements image spec

// Multi-Elements create endpoint only supports kling-v1-6 (default).
const MULTI_ELEMENTS_MODELS = ["kling-v1-6"] as const;
const MULTI_ELEMENTS_MODES = ["std", "pro"] as const;
const MULTI_ELEMENTS_DURATIONS = ["5", "10"] as const;
const EDIT_MODES = ["addition", "swap", "removal"] as const;

/** Normalized [0,1] click coordinate used by the selection helpers. */
const pointSchema = z.object({
  x: z.number().min(0).max(1).describe("X coordinate, normalized [0,1] (top-left origin)."),
  y: z.number().min(0).max(1).describe("Y coordinate, normalized [0,1] (top-left origin)."),
});

/**
 * Multi-Elements video editing: add / swap / remove elements inside an existing
 * video. The workflow is:
 *   1. kling_multi_elements_init_selection  -> returns a session_id (valid 24h)
 *   2. kling_multi_elements_add_selection   -> click points to segment elements
 *      (delete / clear / preview to refine the masks)
 *   3. kling_multi_elements_to_video        -> async generation task (poll it)
 *
 * The selection helpers (init/add/delete/clear/preview) are SYNCHRONOUS
 * request/response calls (no task_id to poll); only the final create call is a
 * standard poll-task.
 */
export function registerMultiElementsTools(server: McpServer, ctx: ToolContext): void {
  // ── 1. Initialize a video for editing (synchronous) ──────────────────
  server.registerTool(
    "kling_multi_elements_init_selection",
    {
      title: "Kling — Multi-Elements: Init Selection",
      description:
        "Start a Multi-Elements editing session by parsing a source video. Provide EXACTLY ONE of " +
        "video_id (a Kling-generated video from the last 30 days) or video_url (.mp4/.mov, 720–2160px " +
        "each dimension, 24/30/60 fps). Source duration must be 2–5s (for a 5s output) or 7–10s (for a " +
        "10s output). Synchronous: returns a session_id (valid 24h) plus parsed metadata (fps, " +
        "original_duration, total_frame, normalized_video) used by later steps. Local paths/file:// " +
        "URLs auto-encode to Base64; http(s) URLs pass through.",
      inputSchema: {
        video_id: z
          .string()
          .optional()
          .describe("ID of a Kling-generated video (last 30 days). Mutually exclusive with video_url."),
        video_url: z
          .string()
          .optional()
          .describe(
            "Source video (URL/local path/data URI). .mp4/.mov, 720–2160px each dim, fps 24/30/60. " +
              "Mutually exclusive with video_id.",
          ),
      },
      annotations: {
        title: "Kling — Multi-Elements: Init Selection",
        readOnlyHint: false,
        openWorldHint: true,
      },
    },
    handler(async (args) => {
      if (!args.video_id && !args.video_url) {
        throw new Error("Provide exactly one of `video_id` or `video_url`.");
      }
      if (args.video_id && args.video_url) {
        throw new Error("`video_id` and `video_url` are mutually exclusive — provide only one.");
      }
      const body: Record<string, unknown> = {};
      if (args.video_id) body.video_id = args.video_id;
      if (args.video_url) body.video_url = await resolveMediaField(args.video_url, { maxBytes: IMAGE_MAX_BYTES });

      const data = await ctx.client.request("POST", HELPER_ENDPOINTS.multi_elements_init_selection, { body });
      return text(JSON.stringify(data, null, 2));
    }),
  );

  // ── 2a. Add a selection area (synchronous) ───────────────────────────
  server.registerTool(
    "kling_multi_elements_add_selection",
    {
      title: "Kling — Multi-Elements: Add Selection",
      description:
        "Add a positive selection on one frame to segment an element, using normalized [0,1] click " +
        "points (top-left origin). Up to 10 frames may be marked per session and up to 10 points per " +
        "frame; only 1 frame per call. Synchronous: returns the segmentation masks (res.rle_mask_list " +
        "with rle_mask.counts RLE + png_mask.base64).",
      inputSchema: {
        session_id: z.string().describe("Session ID from kling_multi_elements_init_selection."),
        frame_index: z
          .number()
          .int()
          .min(0)
          .describe("Frame number to mark. Max 10 frames marked per session; one frame per call."),
        points: z
          .array(pointSchema)
          .min(1)
          .max(10)
          .describe("Click coordinates (1–10 per frame), each x,y in [0,1] (top-left origin)."),
      },
      annotations: {
        title: "Kling — Multi-Elements: Add Selection",
        readOnlyHint: false,
        openWorldHint: true,
      },
    },
    handler(async (args) => {
      const body: Record<string, unknown> = {
        session_id: args.session_id,
        frame_index: args.frame_index,
        points: args.points,
      };
      const data = await ctx.client.request("POST", HELPER_ENDPOINTS.multi_elements_add_selection, { body });
      return text(JSON.stringify(data, null, 2));
    }),
  );

  // ── 2b. Delete a selection area (synchronous) ────────────────────────
  server.registerTool(
    "kling_multi_elements_delete_selection",
    {
      title: "Kling — Multi-Elements: Delete Selection",
      description:
        "Remove a previously added selection point on a frame. The points must EXACTLY match the " +
        "coordinates used in the corresponding add-selection call (normalized [0,1], top-left origin). " +
        "Synchronous: returns the updated segmentation masks (res.rle_mask_list).",
      inputSchema: {
        session_id: z.string().describe("Session ID from kling_multi_elements_init_selection."),
        frame_index: z.number().int().min(0).describe("Frame number the selection point was added on."),
        points: z
          .array(pointSchema)
          .min(1)
          .describe("Click coordinates to delete; must EXACTLY match the add-selection coordinates."),
      },
      annotations: {
        title: "Kling — Multi-Elements: Delete Selection",
        readOnlyHint: false,
        openWorldHint: true,
      },
    },
    handler(async (args) => {
      const body: Record<string, unknown> = {
        session_id: args.session_id,
        frame_index: args.frame_index,
        points: args.points,
      };
      const data = await ctx.client.request("POST", HELPER_ENDPOINTS.multi_elements_delete_selection, { body });
      return text(JSON.stringify(data, null, 2));
    }),
  );

  // ── 2c. Clear all selections (synchronous) ───────────────────────────
  server.registerTool(
    "kling_multi_elements_clear_selection",
    {
      title: "Kling — Multi-Elements: Clear Selection",
      description:
        "Clear ALL marked selection areas for a session, resetting it. Synchronous: returns { status, " +
        "session_id, final_unit_deduction } (no mask result).",
      inputSchema: {
        session_id: z.string().describe("Session ID from kling_multi_elements_init_selection."),
      },
      annotations: {
        title: "Kling — Multi-Elements: Clear Selection",
        readOnlyHint: false,
        openWorldHint: true,
      },
    },
    handler(async (args) => {
      const body: Record<string, unknown> = { session_id: args.session_id };
      const data = await ctx.client.request("POST", HELPER_ENDPOINTS.multi_elements_clear_selection, { body });
      return text(JSON.stringify(data, null, 2));
    }),
  );

  // ── 2d. Preview the selection (synchronous) ──────────────────────────
  server.registerTool(
    "kling_multi_elements_preview_selection",
    {
      title: "Kling — Multi-Elements: Preview Selection",
      description:
        "Generate a preview showing the current selection masks applied to the video. Synchronous: " +
        "returns res.{ video, video_cover, tracking_output } URLs. Use this to verify your masks " +
        "before submitting the final generation task.",
      inputSchema: {
        session_id: z.string().describe("Session ID from kling_multi_elements_init_selection."),
      },
      annotations: {
        title: "Kling — Multi-Elements: Preview Selection",
        readOnlyHint: false,
        openWorldHint: true,
      },
    },
    handler(async (args) => {
      const body: Record<string, unknown> = { session_id: args.session_id };
      const data = await ctx.client.request("POST", HELPER_ENDPOINTS.multi_elements_preview_selection, { body });
      return text(JSON.stringify(data, null, 2));
    }),
  );

  // ── 3. Create the generation task (async, poll) ──────────────────────
  server.registerTool(
    "kling_multi_elements_to_video",
    {
      title: "Kling — Multi-Elements to Video",
      description:
        "Add, swap, or remove elements in a previously-initialized/masked video to generate a new video. " +
        "Requires a session_id from kling_multi_elements_init_selection (with marked selections for " +
        "swap/removal). edit_mode: addition (image_list 1–2 images required), swap (exactly 1 image " +
        "required), removal (no images). prompt is REQUIRED and must reference the video/image with " +
        "<<<...>>> tokens, e.g. 'Delete the chick from <<<video_1>>>' or 'Using the context of " +
        "<<<video_1>>>, seamlessly add [x] from <<<image_1>>>'. duration 5 needs a 2–5s source; 10 needs " +
        "a 7–10s source. Only model kling-v1-6. Images: .jpg/.jpeg/.png, ≤10MB, ≥300px, aspect 1:2.5–2.5:1; " +
        "local paths/file:// URLs auto-encode to Base64, http(s) URLs pass through. Returns a task_id to poll.",
      inputSchema: {
        session_id: z.string().describe("Session ID from kling_multi_elements_init_selection."),
        edit_mode: z
          .enum(EDIT_MODES)
          .describe("addition: add an element | swap: replace an element | removal: remove an element."),
        prompt: z
          .string()
          .max(2500)
          .describe(
            "Positive prompt (≤2500 chars). MUST reference the video/image with <<<...>>> tokens " +
              "(e.g. <<<video_1>>>, <<<image_1>>>).",
          ),
        image_list: z
          .array(z.string())
          .max(2)
          .optional()
          .describe(
            "Cropped reference images (URL/local path/data URI). Required for addition (1–2 images) and " +
              "swap (exactly 1 image); omit for removal. Each becomes { image: <resolved> }.",
          ),
        model_name: z
          .enum(MULTI_ELEMENTS_MODELS)
          .default("kling-v1-6")
          .describe("Model. Only kling-v1-6 is supported."),
        negative_prompt: z.string().max(2500).optional().describe("What to avoid (≤2500 chars)."),
        mode: z.enum(MULTI_ELEMENTS_MODES).optional().describe("std (default) | pro."),
        duration: z
          .enum(MULTI_ELEMENTS_DURATIONS)
          .optional()
          .describe("Output seconds: '5' (default, needs 2–5s source) or '10' (needs 7–10s source)."),
        watermark_info: watermarkInfo,
        callback_url: callbackUrl,
        external_task_id: externalTaskId,
      },
      annotations: {
        title: "Kling — Multi-Elements to Video",
        readOnlyHint: false,
        openWorldHint: true,
      },
    },
    handler(async (args) => {
      if (args.edit_mode === "addition" && (!args.image_list || args.image_list.length < 1)) {
        throw new Error("edit_mode 'addition' requires image_list with 1–2 images.");
      }
      if (args.edit_mode === "swap" && (!args.image_list || args.image_list.length !== 1)) {
        throw new Error("edit_mode 'swap' requires exactly 1 image in image_list.");
      }

      let image_list: Array<{ image: string }> | undefined;
      if (args.image_list?.length) {
        const resolved = await resolveMediaList(args.image_list, { maxBytes: IMAGE_MAX_BYTES });
        image_list = resolved.map((image) => ({ image }));
      }

      const body: Record<string, unknown> = {
        model_name: args.model_name,
        session_id: args.session_id,
        edit_mode: args.edit_mode,
        image_list,
        prompt: args.prompt,
        negative_prompt: args.negative_prompt,
        mode: args.mode,
        duration: args.duration,
        watermark_info: args.watermark_info,
        callback_url: args.callback_url,
        external_task_id: args.external_task_id,
      };
      return submitTask(ctx, "multi_elements", body, { label: "multi-elements" });
    }),
  );
}
