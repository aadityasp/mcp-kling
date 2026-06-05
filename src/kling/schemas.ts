import { z } from "zod";

/**
 * Reusable model-name enums (verbatim from the Kling capability map) and shared
 * Zod fragments used across multiple tool modules. Keeping them here guarantees
 * every module spells model names and nested objects identically.
 *
 * NOTE: model availability depends on your account/plan. An unauthorized model
 * returns service code 1103. Newer models (kling-v3, kling-v3-omni, kling-video-o1,
 * kling-v2-6) may require specific access.
 */

// ── Model enums ───────────────────────────────────────────────────────
export const TEXT_TO_VIDEO_MODELS = [
  "kling-v1",
  "kling-v1-6",
  "kling-v2-master",
  "kling-v2-1-master",
  "kling-v2-5-turbo",
  "kling-v2-6",
  "kling-v3",
] as const;

export const IMAGE_TO_VIDEO_MODELS = [
  "kling-v1",
  "kling-v1-5",
  "kling-v1-6",
  "kling-v2-master",
  "kling-v2-1",
  "kling-v2-1-master",
  "kling-v2-5-turbo",
  "kling-v2-6",
  "kling-v3",
] as const;

export const OMNI_VIDEO_MODELS = ["kling-video-o1", "kling-v3-omni"] as const;

export const IMAGE_MODELS = [
  "kling-v1",
  "kling-v1-5",
  "kling-v2",
  "kling-v2-new",
  "kling-v2-1",
  "kling-v3",
] as const;

export const OMNI_IMAGE_MODELS = ["kling-image-o1", "kling-v3-omni"] as const;

export const VIRTUAL_TRYON_MODELS = [
  "kolors-virtual-try-on-v1",
  "kolors-virtual-try-on-v1-5",
] as const;

// Sensible modern defaults (overridable; documented in tool descriptions).
export const DEFAULT_TEXT_TO_VIDEO_MODEL = "kling-v2-5-turbo";
export const DEFAULT_IMAGE_TO_VIDEO_MODEL = "kling-v2-5-turbo";
export const DEFAULT_IMAGE_MODEL = "kling-v2-1";
export const DEFAULT_TRYON_MODEL = "kolors-virtual-try-on-v1-5";

// ── Shared scalar fragments ───────────────────────────────────────────
export const ASPECT_RATIOS = ["16:9", "9:16", "1:1"] as const;
export const VIDEO_DURATIONS = ["3", "4", "5", "6", "7", "8", "9", "10", "11", "12", "13", "14", "15"] as const;
export const VIDEO_MODES = ["std", "pro", "4k"] as const;

export const callbackUrl = z
  .string()
  .url()
  .optional()
  .describe("Optional webhook URL Kling calls when the task status changes.");

export const externalTaskId = z
  .string()
  .optional()
  .describe("Your own task id (must be unique within your account).");

export const cfgScale = z
  .number()
  .min(0)
  .max(1)
  .optional()
  .describe("Flexibility 0–1 (higher = follows prompt more strictly). NOT supported by kling-v2.x models.");

// ── Camera control (text2video / image2video) ─────────────────────────
const cameraConfigField = z
  .number()
  .min(-10)
  .max(10)
  .optional()
  .describe("Range [-10, 10]. Only ONE of the 6 config fields may be non-zero.");

export const cameraControlSchema = z
  .object({
    type: z
      .enum(["simple", "down_back", "forward_up", "right_turn_forward", "left_turn_forward"])
      .describe("Camera movement preset. Use 'simple' to specify custom config."),
    config: z
      .object({
        horizontal: cameraConfigField,
        vertical: cameraConfigField,
        pan: cameraConfigField,
        tilt: cameraConfigField,
        roll: cameraConfigField,
        zoom: cameraConfigField,
      })
      .optional()
      .describe("Required only when type='simple'; omit for other types."),
  })
  .optional()
  .describe(
    "Camera movement. Mutually exclusive with image_tail and masks on image2video. Support varies by model/mode.",
  );

// ── Multi-shot storyboards ────────────────────────────────────────────
export const multiPromptSchema = z
  .array(
    z.object({
      index: z.number().int().describe("Shot sequence number (required; defines storyboard order)."),
      prompt: z.string().max(512).describe("Storyboard prompt (≤512 chars)."),
      duration: z.string().describe("Storyboard duration in seconds (≥1, ≤ total; sum must equal total duration)."),
    }),
  )
  .min(1)
  .max(6)
  .optional()
  .describe("Up to 6 storyboards. Required when multi_shot=true and shot_type='customize'.");

export const watermarkInfo = z
  .object({ enabled: z.boolean() })
  .optional()
  .describe("Watermark settings, e.g. { enabled: false }.");

// ── Pagination (list queries) ─────────────────────────────────────────
export const pageNum = z.number().int().min(1).optional().describe("Page number (default 1).");
export const pageSize = z.number().int().min(1).max(1000).optional().describe("Items per page (default 30; max 1000).");
