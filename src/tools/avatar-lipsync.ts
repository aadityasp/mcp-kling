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

// Avatar reference image: .jpg/.jpeg/.png, ≤10MB per the avatar spec.
const IMAGE_MAX_BYTES = 10 * 1024 * 1024;
// Lip-sync / avatar driving audio: .mp3/.wav/.m4a/.aac, ≤5MB per the specs.
const AUDIO_MAX_BYTES = 5 * 1024 * 1024;
// Identify-face video upload: .mp4/.mov, ≤100MB per the lip-sync spec.
const VIDEO_MAX_BYTES = 100 * 1024 * 1024;

/**
 * Avatar & lip-sync tools.
 *
 *  - kling_identify_face  — synchronous helper: detect faces in a video and get a
 *                           session_id + face_id values to feed into lip-sync.
 *  - kling_lip_sync       — advanced lip-sync: drive a chosen face in an existing
 *                           video with TTS audio (audio_id) or a sound file.
 *  - kling_avatar         — digital-human broadcast video from one photo + audio.
 */
export function registerAvatarLipsyncTools(server: McpServer, ctx: ToolContext): void {
  // ── kling_identify_face (synchronous helper) ────────────────────────
  server.registerTool(
    "kling_identify_face",
    {
      title: "Kling — Identify Face (lip-sync prep)",
      description:
        "Detect the faces in a video so they can be lip-synced. This is the REQUIRED first step before " +
        "kling_lip_sync: it returns a session_id plus a list of faces (face_id, face_image, start/end times in ms). " +
        "Pass exactly one of video_id (a Kling-generated video, ≤60s, made in the last 30 days) or video_url " +
        "(.mp4/.mov, ≤100MB, 2–60s, 720p/1080p, width & height 512–2160px). Local file paths and file:// URLs " +
        "auto-encode to Base64; http(s) URLs pass through. This call is synchronous — it returns face data " +
        "immediately rather than a task to poll.",
      inputSchema: {
        video_id: z
          .string()
          .optional()
          .describe(
            "ID of a Kling-generated video to lip-sync. Mutually exclusive with video_url (provide exactly one). " +
              "Only videos generated within the last 30 days with duration ≤60s are supported.",
          ),
        video_url: z
          .string()
          .optional()
          .describe(
            "Video URL / local path / data URI to lip-sync. Mutually exclusive with video_id (provide exactly one). " +
              ".mp4/.mov, ≤100MB, 2–60s, 720p or 1080p, width & height 512–2160px.",
          ),
      },
      annotations: {
        title: "Kling — Identify Face (lip-sync prep)",
        readOnlyHint: true,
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
      const video_url = args.video_url
        ? await resolveMediaField(args.video_url, { maxBytes: VIDEO_MAX_BYTES })
        : undefined;

      const body: Record<string, unknown> = {
        video_id: args.video_id,
        video_url,
      };
      const data = await ctx.client.request("POST", HELPER_ENDPOINTS.identify_face, { body });
      return text(
        [
          "Identified faces for lip-sync. Use the session_id and a face_id below in kling_lip_sync.",
          "",
          JSON.stringify(data, null, 2),
        ].join("\n"),
      );
    }),
  );

  // ── kling_lip_sync (advanced-lip-sync generation task) ──────────────
  server.registerTool(
    "kling_lip_sync",
    {
      title: "Kling — Advanced Lip-Sync",
      description:
        "Lip-sync a chosen face in an existing video to a piece of audio. Two-step flow: first call " +
        "kling_identify_face to get a session_id and the available face_id values, then call this tool with that " +
        "session_id and a face_choose entry. For each face provide audio via audio_id (TTS-generated, 2–60s, last " +
        "30 days) OR sound_file (.mp3/.wav/.m4a/.aac, ≤5MB, 2–60s) — exactly one, mutually exclusive. sound_file " +
        "local paths and file:// URLs auto-encode to Base64; http(s) URLs pass through. sound_start_time / " +
        "sound_end_time crop the audio (cropped length ≥2s) and sound_insert_time positions it in the video (must " +
        "overlap the face's lip-sync interval ≥2s); all times are in ms. Currently only one-person lip-sync is " +
        "supported. Returns a task_id to poll.",
      inputSchema: {
        session_id: z
          .string()
          .describe("Session ID returned by kling_identify_face. Stays constant during selection/editing."),
        face_choose: z
          .array(
            z.object({
              face_id: z
                .string()
                .describe("Face ID returned by kling_identify_face for the face to drive."),
              audio_id: z
                .string()
                .optional()
                .describe(
                  "TTS-generated audio ID (2–60s, made in last 30 days). Mutually exclusive with sound_file — provide exactly one.",
                ),
              sound_file: z
                .string()
                .optional()
                .describe(
                  "Audio URL / local path / data URI (.mp3/.wav/.m4a/.aac, ≤5MB, 2–60s). Mutually exclusive with audio_id — provide exactly one.",
                ),
              sound_start_time: z
                .number()
                .describe("Start of audio crop, ms from the audio's 0:00. Audio before this is cut; cropped length ≥2s."),
              sound_end_time: z
                .number()
                .describe(
                  "End of audio crop, ms from the audio's 0:00. Audio after this is cut; ≥2s cropped, must not exceed the audio's total duration.",
                ),
              sound_insert_time: z
                .number()
                .describe(
                  "Where to insert the cropped audio, ms from the video's 0:00. Must overlap the face's lip-sync interval ≥2s and stay within the video.",
                ),
              sound_volume: z
                .number()
                .min(0)
                .max(2)
                .optional()
                .describe("Inserted-audio volume, range [0, 2] (default 1; higher = louder)."),
              original_audio_volume: z
                .number()
                .min(0)
                .max(2)
                .optional()
                .describe("Original video audio volume, range [0, 2] (default 1). No effect if the source video is silent."),
            }),
          )
          .min(1)
          .max(1)
          .describe("The face(s) to lip-sync. Currently only one-person lip-sync is supported (exactly one entry)."),
        watermark_info: watermarkInfo,
        external_task_id: externalTaskId,
        callback_url: callbackUrl,
      },
      annotations: {
        title: "Kling — Advanced Lip-Sync",
        readOnlyHint: false,
        openWorldHint: true,
      },
    },
    handler(async (args) => {
      const face_choose = await Promise.all(
        args.face_choose.map(async (fc) => {
          if (!fc.audio_id && !fc.sound_file) {
            throw new Error("Each face_choose entry needs exactly one of `audio_id` or `sound_file`.");
          }
          if (fc.audio_id && fc.sound_file) {
            throw new Error("`audio_id` and `sound_file` are mutually exclusive — provide only one per face.");
          }
          return {
            face_id: fc.face_id,
            audio_id: fc.audio_id,
            sound_file: fc.sound_file
              ? await resolveMediaField(fc.sound_file, { maxBytes: AUDIO_MAX_BYTES })
              : undefined,
            sound_start_time: fc.sound_start_time,
            sound_end_time: fc.sound_end_time,
            sound_insert_time: fc.sound_insert_time,
            sound_volume: fc.sound_volume,
            original_audio_volume: fc.original_audio_volume,
          };
        }),
      );

      const body: Record<string, unknown> = {
        session_id: args.session_id,
        face_choose,
        watermark_info: args.watermark_info,
        external_task_id: args.external_task_id,
        callback_url: args.callback_url,
      };
      return submitTask(ctx, "lip_sync", body, { label: "lip-sync" });
    }),
  );

  // ── kling_avatar (avatar/image2video generation task) ───────────────
  server.registerTool(
    "kling_avatar",
    {
      title: "Kling — Avatar (digital human)",
      description:
        "Generate a talking digital-human / broadcast video from one photo plus audio. Provide an avatar image " +
        "(.jpg/.jpeg/.png, ≤10MB, ≥300px, aspect ratio 1:2.5–2.5:1) and audio via audio_id (TTS-generated, 2–300s, " +
        "last 30 days) OR sound_file (.mp3/.wav/.m4a/.aac, ≤5MB, 2–300s) — exactly one, mutually exclusive. An " +
        "optional prompt (≤2500 chars) can describe actions, emotions, and camera moves. Local file paths and " +
        "file:// URLs auto-encode to Base64; http(s) URLs pass through. Returns a task_id to poll.",
      inputSchema: {
        image: z
          .string()
          .describe(
            "Avatar reference image: URL, local path, or data URI. .jpg/.jpeg/.png, ≤10MB, ≥300px, aspect ratio 1:2.5–2.5:1.",
          ),
        audio_id: z
          .string()
          .optional()
          .describe(
            "TTS-generated audio ID (2–300s, made in last 30 days). Mutually exclusive with sound_file — provide exactly one.",
          ),
        sound_file: z
          .string()
          .optional()
          .describe(
            "Driving audio URL / local path / data URI (.mp3/.wav/.m4a/.aac, ≤5MB, 2–300s). Mutually exclusive with audio_id — provide exactly one.",
          ),
        prompt: z
          .string()
          .max(2500)
          .optional()
          .describe("Optional prompt (≤2500 chars) describing avatar actions, emotions, and camera movements."),
        mode: z
          .enum(["std", "pro"])
          .optional()
          .describe("Generation mode (default std). std: cost-effective; pro: higher quality. Support varies by model/mode."),
        watermark_info: watermarkInfo,
        callback_url: callbackUrl,
        external_task_id: externalTaskId,
      },
      annotations: {
        title: "Kling — Avatar (digital human)",
        readOnlyHint: false,
        openWorldHint: true,
      },
    },
    handler(async (args) => {
      if (!args.audio_id && !args.sound_file) {
        throw new Error("Provide exactly one of `audio_id` or `sound_file`.");
      }
      if (args.audio_id && args.sound_file) {
        throw new Error("`audio_id` and `sound_file` are mutually exclusive — provide only one.");
      }
      const [image, sound_file] = await Promise.all([
        resolveMediaField(args.image, { maxBytes: IMAGE_MAX_BYTES }),
        args.sound_file
          ? resolveMediaField(args.sound_file, { maxBytes: AUDIO_MAX_BYTES })
          : Promise.resolve(undefined),
      ]);

      const body: Record<string, unknown> = {
        image,
        audio_id: args.audio_id,
        sound_file,
        prompt: args.prompt,
        mode: args.mode,
        watermark_info: args.watermark_info,
        callback_url: args.callback_url,
        external_task_id: args.external_task_id,
      };
      return submitTask(ctx, "avatar", body, { label: "avatar" });
    }),
  );
}
