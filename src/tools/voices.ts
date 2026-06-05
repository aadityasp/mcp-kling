import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { type ToolContext, handler, submitTask, text, resolveMediaField } from "./_shared.js";
import { HELPER_ENDPOINTS } from "../kling/endpoints.js";
import { callbackUrl, externalTaskId, pageNum, pageSize } from "../kling/schemas.js";

// Voice sample: .mp3/.wav audio or .mp4/.mov video, 5–30s clean single human voice.
// No hard byte cap is documented for the sample, but cap generously to avoid huge
// Base64 payloads when a local path is auto-encoded.
const VOICE_SAMPLE_MAX_BYTES = 100 * 1024 * 1024; // 100MB (matches video upload limits)

/** A single voice entry as returned in task_result.voices[]. */
interface Voice {
  voice_id?: string;
  voice_name?: string;
  trial_url?: string;
  owned_by?: string;
}

/** A preset/custom-voice task object (list shape). */
interface VoiceTask {
  task_id?: string;
  task_status?: string;
  task_status_msg?: string;
  created_at?: number;
  updated_at?: number;
  task_result?: { voices?: Voice[] };
}

/**
 * Custom-voice (voice clone) tools: create a cloned voice from an audio/video
 * sample, list the official preset voice library, and delete a custom voice.
 *
 * Only voice creation is an async task (poll with the generic task tools); the
 * list and delete operations are synchronous request/response helpers.
 */
export function registerVoiceTools(server: McpServer, ctx: ToolContext): void {
  server.registerTool(
    "kling_create_custom_voice",
    {
      title: "Kling — Create Custom Voice (Voice Clone)",
      description:
        "Clone a voice from an audio/video sample, producing a reusable voice_id (usable in TTS and " +
        "image-to-video voice_list). Provide the sample via EITHER voice_url (audio .mp3/.wav or video " +
        ".mp4/.mov) OR video_id (a prior Kling video generated on the V2.6 model with sound='on', or via " +
        "the Avatar / Lip-Sync APIs). The sample must be clean, noise-free, a single human voice, 5–30s long. " +
        "Local file paths and file:// URLs auto-encode to Base64; http(s) URLs pass through. " +
        "Returns a task_id to poll; on success the result contains the new voice_id.",
      inputSchema: {
        voice_name: z
          .string()
          .max(20)
          .describe("Name for the cloned voice (≤20 chars). Required."),
        voice_url: z
          .string()
          .optional()
          .describe(
            "Voice sample: URL, local path, or data URI. Audio .mp3/.wav or video .mp4/.mov; clean single " +
              "human voice, 5–30s. Provide either voice_url or video_id.",
          ),
        video_id: z
          .string()
          .optional()
          .describe(
            "ID of a prior Kling video to source audio from (V2.6 + sound='on', or Avatar/Lip-Sync output). " +
              "Provide either voice_url or video_id.",
          ),
        callback_url: callbackUrl,
        external_task_id: externalTaskId,
      },
      annotations: {
        title: "Kling — Create Custom Voice (Voice Clone)",
        readOnlyHint: false,
        openWorldHint: true,
      },
    },
    handler(async (args) => {
      if (!args.voice_url && !args.video_id) {
        throw new Error("Provide a voice sample via either `voice_url` or `video_id`.");
      }
      const voice_url = args.voice_url
        ? await resolveMediaField(args.voice_url, { maxBytes: VOICE_SAMPLE_MAX_BYTES })
        : undefined;

      const body: Record<string, unknown> = {
        voice_name: args.voice_name,
        voice_url,
        video_id: args.video_id,
        callback_url: args.callback_url,
        external_task_id: args.external_task_id,
      };
      return submitTask(ctx, "custom_voice", body, { label: "voice clone" });
    }),
  );

  server.registerTool(
    "kling_list_voices",
    {
      title: "Kling — List Preset Voices",
      description:
        "List Kling's official preset voice library (synchronous GET; no polling). Returns each voice's " +
        "voice_id, voice_name, owner, and a trial/preview URL — use a voice_id with kling_text_to_speech " +
        "or in image-to-video voice_list. Paginated (default page 1, 30 per page).",
      inputSchema: {
        pageNum,
        pageSize,
      },
      annotations: { title: "Kling — List Preset Voices", readOnlyHint: true, openWorldHint: true },
    },
    handler(async (args) => {
      const data = await ctx.client.get<VoiceTask[]>(HELPER_ENDPOINTS.presets_voices, {
        pageNum: args.pageNum,
        pageSize: args.pageSize,
      });

      const voices: Voice[] = [];
      for (const task of data ?? []) {
        for (const v of task.task_result?.voices ?? []) voices.push(v);
      }
      if (!voices.length) return text("No preset voices found on this page.");

      const lines = voices.map((v) => {
        const id = v.voice_id ?? "?";
        const name = v.voice_name ?? "(unnamed)";
        const owner = v.owned_by ?? "?";
        const trial = v.trial_url ? ` — trial: ${v.trial_url}` : "";
        return `- ${name} [voice_id: ${id}, owned_by: ${owner}]${trial}`;
      });
      return text(`Preset voices (${voices.length}):\n${lines.join("\n")}`);
    }),
  );

  server.registerTool(
    "kling_delete_custom_voice",
    {
      title: "Kling — Delete Custom Voice",
      description:
        "Delete a custom (cloned) voice by voice_id (synchronous POST; no polling). Only custom voices can " +
        "be deleted — official 'kling' preset voices cannot. Returns the delete task's id and status.",
      inputSchema: {
        voice_id: z
          .string()
          .describe("ID of the custom voice to delete (from kling_create_custom_voice). Required."),
      },
      annotations: { title: "Kling — Delete Custom Voice", readOnlyHint: false, openWorldHint: true },
    },
    handler(async (args) => {
      const data = await ctx.client.request<{ task_id?: string; task_status?: string }>(
        "POST",
        HELPER_ENDPOINTS.delete_voices,
        { body: { voice_id: args.voice_id } },
      );
      return text(
        [
          `🗑️ Delete requested for voice_id ${args.voice_id}.`,
          `task_id: ${data.task_id ?? "(none)"}`,
          `status: ${data.task_status ?? "(unknown)"}`,
        ].join("\n"),
      );
    }),
  );
}
