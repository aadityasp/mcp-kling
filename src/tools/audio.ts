import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import {
  type ToolContext,
  handler,
  submitTask,
  resolveMediaField,
} from "./_shared.js";
import { callbackUrl, externalTaskId } from "../kling/schemas.js";

// video-to-audio accepts videos up to 100MB (.mp4/.mov, 3–20s).
const VIDEO_MAX_BYTES = 100 * 1024 * 1024;

/**
 * Audio generation tools:
 *   1. kling_text_to_audio   — sound/music from a text prompt.
 *   2. kling_video_to_audio  — sound effects + BGM for a video.
 *   3. kling_text_to_speech  — TTS from text with a chosen voice.
 *
 * All three follow the standard async task pattern (submit -> poll). None of
 * them accept a model_name. Each handler resolves any media inputs first, then
 * assembles a plain body (undefined keys are stripped by the client) and calls
 * submitTask(ctx, kind, body).
 */
export function registerAudioTools(server: McpServer, ctx: ToolContext): void {
  server.registerTool(
    "kling_text_to_audio",
    {
      title: "Kling — Text to Audio",
      description:
        "Generate a sound effect / music clip from a text prompt with Kling AI. The prompt (≤200 chars) " +
        "describes the audio to produce; duration is 3.0–10.0 seconds (one decimal place). Output provides " +
        "both MP3 (url_mp3) and WAV (url_wav). Returns a task_id to poll; result URLs are deleted after 30 days.",
      inputSchema: {
        prompt: z
          .string()
          .max(200)
          .describe("Text prompt describing the audio to generate (≤200 chars). Required."),
        duration: z
          .number()
          .min(3)
          .max(10)
          .describe("Generated audio duration in seconds. Range 3.0–10.0, one decimal place. Required."),
        callback_url: callbackUrl,
        external_task_id: externalTaskId,
      },
      annotations: { title: "Kling — Text to Audio", readOnlyHint: false, openWorldHint: true },
    },
    handler(async (args) => {
      const body: Record<string, unknown> = {
        prompt: args.prompt,
        duration: args.duration,
        callback_url: args.callback_url,
        external_task_id: args.external_task_id,
      };
      return submitTask(ctx, "text_to_audio", body, { label: "text-to-audio" });
    }),
  );

  server.registerTool(
    "kling_video_to_audio",
    {
      title: "Kling — Video to Audio",
      description:
        "Generate sound effects and background music for a video. Provide EXACTLY ONE source: video_id " +
        "(a Kling-generated video, ≤30 days old, 3.0–20.0s) OR video_url (.mp4/.mov, ≤100MB, 3.0–20.0s). " +
        "Optionally steer with sound_effect_prompt and bgm_prompt (each ≤200 chars) and enable asmr_mode for " +
        "immersive detailed sound. video_url local paths and file:// URLs auto-encode to Base64; http(s) URLs " +
        "pass through. Returns a task_id to poll (output includes both the re-rendered video and MP3/WAV audio); " +
        "result URLs are deleted after 30 days.",
      inputSchema: {
        video_id: z
          .string()
          .optional()
          .describe(
            "ID of a Kling-generated video (≤30 days old, 3.0–20.0s). Mutually exclusive with video_url — " +
              "provide exactly one.",
          ),
        video_url: z
          .string()
          .optional()
          .describe(
            "Source video: URL, local path, or data URI (.mp4/.mov, ≤100MB, 3.0–20.0s). Mutually exclusive " +
              "with video_id — provide exactly one.",
          ),
        sound_effect_prompt: z
          .string()
          .max(200)
          .optional()
          .describe("Sound effect prompt (≤200 chars)."),
        bgm_prompt: z
          .string()
          .max(200)
          .optional()
          .describe("Background-music prompt (≤200 chars)."),
        asmr_mode: z
          .boolean()
          .optional()
          .describe("Enable ASMR mode (enhances detailed sound effects). Default false."),
        callback_url: callbackUrl,
        external_task_id: externalTaskId,
      },
      annotations: { title: "Kling — Video to Audio", readOnlyHint: false, openWorldHint: true },
    },
    handler(async (args) => {
      if (!args.video_id === !args.video_url) {
        throw new Error("Provide exactly one of `video_id` or `video_url` (not both, not neither).");
      }
      const video_url = args.video_url
        ? await resolveMediaField(args.video_url, { maxBytes: VIDEO_MAX_BYTES })
        : undefined;

      const body: Record<string, unknown> = {
        video_id: args.video_id,
        video_url,
        sound_effect_prompt: args.sound_effect_prompt,
        bgm_prompt: args.bgm_prompt,
        asmr_mode: args.asmr_mode,
        callback_url: args.callback_url,
        external_task_id: args.external_task_id,
      };
      return submitTask(ctx, "video_to_audio", body, { label: "video-to-audio" });
    }),
  );

  server.registerTool(
    "kling_text_to_speech",
    {
      title: "Kling — Text to Speech",
      description:
        "Synthesize speech audio from text (TTS). Provide text (≤1000 chars), a voice_id (see Kling's Voice " +
        "Guide; e.g. oversea_male1), and voice_language ('zh' or 'en', matching the voice). Optionally set " +
        "voice_speed (0.8–2.0, one decimal place; out-of-range values are clamped). The voice_id and " +
        "voice_language must correspond. Returns a task_id to poll; result audio URLs are deleted after 30 days.",
      inputSchema: {
        text: z
          .string()
          .max(1000)
          .describe("Text content to synthesize (≤1000 chars). Required."),
        voice_id: z
          .string()
          .describe("Voice ID from Kling's Voice Guide (e.g. 'oversea_male1'). Required; must match voice_language."),
        voice_language: z
          .enum(["zh", "en"])
          .default("zh")
          .describe("Voice language: 'zh' or 'en'. Must correspond to voice_id. Default 'zh'."),
        voice_speed: z
          .number()
          .min(0.8)
          .max(2.0)
          .optional()
          .describe("Speech rate, 0.8–2.0 (one decimal place). Default 1.0; out-of-range values are clamped."),
      },
      annotations: { title: "Kling — Text to Speech", readOnlyHint: false, openWorldHint: true },
    },
    handler(async (args) => {
      const body: Record<string, unknown> = {
        text: args.text,
        voice_id: args.voice_id,
        voice_language: args.voice_language,
        voice_speed: args.voice_speed,
      };
      // The TTS docs only document the Create (POST) endpoint and the create
      // response can already embed task_result.audios (effectively synchronous).
      // We still submit via the standard task path; the query/wait tools tolerate
      // an already-succeeded task.
      return submitTask(ctx, "text_to_speech", body, { label: "text-to-speech" });
    }),
  );
}
