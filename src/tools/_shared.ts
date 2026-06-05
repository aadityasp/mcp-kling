import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { AppConfig } from "../config.js";
import { KlingClient, type KlingTask } from "../kling/client.js";
import { KlingApiError } from "../kling/errors.js";
import { createPath, querySinglePath, type TaskKind } from "../kling/endpoints.js";
import { resolveMedia, downloadToFile, type ResolveMediaOptions } from "../kling/media.js";

/**
 * Context handed to every tool module. The contract for a module is a single
 * exported `register<Name>Tools(server, ctx)` function that calls
 * `server.registerTool(...)` for each of its tools.
 */
export interface ToolContext {
  client: KlingClient;
  config: AppConfig;
}

export type ToolModule = (server: McpServer, ctx: ToolContext) => void;

// ── Result helpers ────────────────────────────────────────────────────
export function text(body: string): CallToolResult {
  return { content: [{ type: "text", text: body }] };
}

export function errorText(message: string): CallToolResult {
  return { content: [{ type: "text", text: message }], isError: true };
}

/**
 * Wrap a tool handler so any thrown error becomes a clean isError result
 * (with Kling service-code context) instead of an unhandled rejection.
 */
export function handler<A>(
  fn: (args: A) => Promise<CallToolResult>,
): (args: A) => Promise<CallToolResult> {
  return async (args: A) => {
    try {
      return await fn(args);
    } catch (err) {
      if (err instanceof KlingApiError) return errorText(err.message);
      return errorText(`Error: ${err instanceof Error ? err.message : String(err)}`);
    }
  };
}

// ── Media helpers ─────────────────────────────────────────────────────
/**
 * Resolve a media argument (URL / file path / data URI) to the string Kling
 * expects (bare Base64 for local files, URL passthrough otherwise).
 */
export function resolveMediaField(
  value: string,
  opts?: ResolveMediaOptions,
): Promise<string> {
  return resolveMedia(value, opts);
}

/** Resolve an array of media inputs in parallel. */
export function resolveMediaList(
  values: string[],
  opts?: ResolveMediaOptions,
): Promise<string[]> {
  return Promise.all(values.map((v) => resolveMedia(v, opts)));
}

// ── Task submission + formatting ──────────────────────────────────────
/**
 * Create a task of `kind` with `body`, then return a standard response telling
 * the caller the task id and exactly how to poll for the result.
 */
export async function submitTask(
  ctx: ToolContext,
  kind: TaskKind,
  body: Record<string, unknown>,
  opts: { label?: string } = {},
): Promise<CallToolResult> {
  const task = await ctx.client.createTask(createPath(kind), body);
  const label = opts.label ?? kind.replace(/_/g, " ");

  // Some endpoints (e.g. TTS) return a finished result synchronously in the
  // create response — surface it immediately instead of asking the caller to poll.
  const immediate = extractResultUrls(task.task_result);
  if (task.task_status === "succeed" && immediate.length) {
    return text(`✅ ${label} complete.\n\n${formatTask(kind, task)}`);
  }

  return text(
    [
      `✅ Submitted ${label} task.`,
      `task_id: ${task.task_id}`,
      `status: ${task.task_status}`,
      "",
      `Next: poll with kling_wait_for_task { kind: "${kind}", task_id: "${task.task_id}" } ` +
        `(or kling_query_task for a one-shot check). Result URLs expire after 30 days.`,
    ].join("\n"),
  );
}

/** Pretty-print a queried task, including any output URLs found in task_result. */
export function formatTask(kind: string, task: KlingTask): string {
  const lines = [
    `kind: ${kind}`,
    `task_id: ${task.task_id}`,
    `status: ${task.task_status}`,
  ];
  if (task.task_status_msg) lines.push(`message: ${task.task_status_msg}`);

  const urls = extractResultUrls(task.task_result);
  if (task.task_status === "succeed") {
    if (urls.length) {
      lines.push("", "results:");
      for (const u of urls) lines.push(`- ${u.kind}: ${u.url}${u.duration ? ` (${u.duration}s)` : ""}`);
      lines.push("", "Note: result URLs are deleted by Kling after 30 days — download to keep them.");
    } else {
      lines.push("", `raw task_result: ${JSON.stringify(task.task_result ?? {})}`);
    }
  } else if (task.task_status === "failed") {
    lines.push("", "The task failed. Check the message above (often content moderation or an invalid input).");
  }
  return lines.join("\n");
}

export interface ResultUrl {
  kind: string;
  url: string;
  duration?: string;
}

// URL-bearing keys seen across Kling endpoints (videos use `url`; audio uses
// `url_mp3`/`url_wav`; AI multi-shot uses `url_1`/`url_2`/`url_3`).
const URL_KEYS = ["url", "url_mp3", "url_wav", "url_1", "url_2", "url_3"] as const;

/** Pull output URLs out of a task_result regardless of which array/field it uses. */
export function extractResultUrls(result: Record<string, unknown> | undefined): ResultUrl[] {
  if (!result) return [];
  const out: ResultUrl[] = [];
  const arrays: Array<[string, unknown]> = [
    ["video", result.videos],
    ["image", result.images],
    ["audio", result.audios],
    ["audio", result.audio],
  ];
  for (const [kind, val] of arrays) {
    if (Array.isArray(val)) {
      for (const item of val) {
        if (!item || typeof item !== "object") continue;
        const rec = item as Record<string, unknown>;
        const duration = typeof rec.duration === "string" ? rec.duration : undefined;
        for (const key of URL_KEYS) {
          if (typeof rec[key] === "string") out.push({ kind, url: rec[key] as string, duration });
        }
      }
    }
  }
  // Some endpoints return url fields directly on the result object.
  for (const key of URL_KEYS) {
    if (typeof result[key] === "string") out.push({ kind: "output", url: result[key] as string });
  }
  return out;
}

/** Download every output URL of a succeeded task into the configured output dir. */
export async function downloadTaskOutputs(
  ctx: ToolContext,
  kind: string,
  task: KlingTask,
): Promise<string[]> {
  const urls = extractResultUrls(task.task_result);
  const saved: string[] = [];
  let i = 0;
  for (const u of urls) {
    const ext = guessExt(u.url, u.kind);
    const name = `${kind}-${task.task_id}-${i++}${ext}`;
    saved.push(await downloadToFile(u.url, ctx.config.outputDir, name));
  }
  return saved;
}

function guessExt(url: string, kind: string): string {
  const m = /\.([a-z0-9]{2,4})(?:\?|$)/i.exec(url);
  if (m?.[1]) return `.${m[1].toLowerCase()}`;
  if (kind === "video") return ".mp4";
  if (kind === "image") return ".png";
  if (kind === "audio") return ".mp3";
  return ".bin";
}

export { querySinglePath };
