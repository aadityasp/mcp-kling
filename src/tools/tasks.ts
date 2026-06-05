import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import {
  type ToolContext,
  handler,
  text,
  formatTask,
  downloadTaskOutputs,
} from "./_shared.js";
import type { KlingTask } from "../kling/client.js";
import { downloadToFile } from "../kling/media.js";
import { TASK_KINDS, querySinglePath, queryListPath, type TaskKind } from "../kling/endpoints.js";
import { pageNum, pageSize } from "../kling/schemas.js";

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * Generic task tools that work for every generation kind via the central
 * endpoint map — so we don't need a separate status tool per capability.
 */
export function registerTaskTools(server: McpServer, ctx: ToolContext): void {
  server.registerTool(
    "kling_query_task",
    {
      title: "Kling — Query Task",
      description:
        "Check the status of any Kling task once. `kind` is the capability that created it " +
        "(e.g. text_to_video, image_generation). When the task has succeeded the result URLs are returned. " +
        "Set download=true to also save outputs locally.",
      inputSchema: {
        kind: z.enum(TASK_KINDS).describe("The capability that created the task."),
        task_id: z.string().describe("The task_id returned at submission."),
        download: z.boolean().optional().describe("Save outputs to the output directory if the task succeeded."),
      },
      annotations: { title: "Kling — Query Task", readOnlyHint: true, openWorldHint: true },
    },
    handler(async (args) => {
      const task = await ctx.client.queryTask(querySinglePath(args.kind, args.task_id));
      let out = formatTask(args.kind, task);
      if (args.download && task.task_status === "succeed") {
        const saved = await downloadTaskOutputs(ctx, args.kind, task);
        if (saved.length) out += `\n\nSaved:\n${saved.map((s) => `- ${s}`).join("\n")}`;
      }
      return text(out);
    }),
  );

  server.registerTool(
    "kling_wait_for_task",
    {
      title: "Kling — Wait for Task",
      description:
        "Poll a Kling task until it succeeds or fails (or the timeout elapses), then return the result. " +
        "Use this to get the final video/image/audio in a single call. Optionally downloads outputs.",
      inputSchema: {
        kind: z.enum(TASK_KINDS).describe("The capability that created the task."),
        task_id: z.string().describe("The task_id returned at submission."),
        timeout_seconds: z.number().int().min(5).max(1800).optional().describe("Max wait (default 300)."),
        poll_interval_seconds: z.number().int().min(2).max(60).optional().describe("Seconds between polls (default 5)."),
        download: z.boolean().optional().describe("Save outputs locally when the task succeeds."),
      },
      annotations: { title: "Kling — Wait for Task", readOnlyHint: true, openWorldHint: true },
    },
    handler(async (args) => {
      const timeoutMs = (args.timeout_seconds ?? 300) * 1000;
      const intervalMs = (args.poll_interval_seconds ?? 5) * 1000;
      const deadline = Date.now() + timeoutMs;
      const path = querySinglePath(args.kind, args.task_id);

      let task: KlingTask = await ctx.client.queryTask(path);
      while (task.task_status !== "succeed" && task.task_status !== "failed") {
        if (Date.now() + intervalMs > deadline) {
          return text(
            `⏳ Timed out after ${args.timeout_seconds ?? 300}s. Last status: ${task.task_status}. ` +
              `The task may still finish — query it again later.\n\n${formatTask(args.kind, task)}`,
          );
        }
        await sleep(intervalMs);
        task = await ctx.client.queryTask(path);
      }

      let out = formatTask(args.kind, task);
      if (args.download && task.task_status === "succeed") {
        const saved = await downloadTaskOutputs(ctx, args.kind, task);
        if (saved.length) out += `\n\nSaved:\n${saved.map((s) => `- ${s}`).join("\n")}`;
      }
      return text(out);
    }),
  );

  server.registerTool(
    "kling_list_tasks",
    {
      title: "Kling — List Tasks",
      description: "List your recent Kling tasks of a given kind (paginated).",
      inputSchema: {
        kind: z.enum(TASK_KINDS).describe("The capability whose tasks to list."),
        page_num: pageNum,
        page_size: pageSize,
      },
      annotations: { title: "Kling — List Tasks", readOnlyHint: true, openWorldHint: true },
    },
    handler(async (args) => {
      const data = await ctx.client.get<KlingTask[] | { tasks?: KlingTask[] }>(queryListPath(args.kind), {
        pageNum: args.page_num,
        pageSize: args.page_size,
      });
      const tasks = Array.isArray(data) ? data : (data.tasks ?? []);
      if (!tasks.length) return text("No tasks found.");
      const lines = tasks.map(
        (t) => `- ${t.task_id} — ${t.task_status}${t.task_status_msg ? ` (${t.task_status_msg})` : ""}`,
      );
      return text(`${tasks.length} task(s) for ${args.kind}:\n${lines.join("\n")}`);
    }),
  );

  server.registerTool(
    "kling_download_result",
    {
      title: "Kling — Download Result",
      description:
        "Download a Kling result URL (video/image/audio) to the local output directory. " +
        "Result URLs expire 30 days after generation.",
      inputSchema: {
        url: z.string().url().describe("The result URL to download."),
        filename: z.string().optional().describe("Optional filename (extension inferred if omitted)."),
      },
      annotations: { title: "Kling — Download Result", readOnlyHint: false, openWorldHint: true },
    },
    handler(async (args) => {
      const saved = await downloadToFile(args.url, ctx.config.outputDir, args.filename);
      return text(`Saved to: ${saved}`);
    }),
  );
}

export const _taskKindsForDocs: TaskKind[] = TASK_KINDS;
