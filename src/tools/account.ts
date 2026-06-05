import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { type ToolContext, handler, text } from "./_shared.js";
import { HELPER_ENDPOINTS } from "../kling/endpoints.js";

interface ResourcePack {
  resource_pack_name: string;
  resource_pack_id: string;
  resource_pack_type: string;
  total_quantity: number;
  remaining_quantity: number;
  purchase_time: number;
  effective_time: number;
  invalid_time: number;
  status: string;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** Account resource-package balance (GET /account/costs). Free to call (keep QPS ≤ 1). */
export function registerAccountTools(server: McpServer, ctx: ToolContext): void {
  server.registerTool(
    "kling_account_balance",
    {
      title: "Kling — Account Balance",
      description:
        "List your Kling resource packages and remaining quantities (credits). Free to call. " +
        "Defaults to the last 90 days if no time window is given. Note: remaining quantities can lag by ~12h.",
      inputSchema: {
        start_time: z.number().int().optional().describe("Window start, Unix ms (default: 90 days ago)."),
        end_time: z.number().int().optional().describe("Window end, Unix ms (default: now)."),
        resource_pack_name: z.string().optional().describe("Filter to a specific package name."),
      },
      annotations: { title: "Kling — Account Balance", readOnlyHint: true, openWorldHint: true },
    },
    handler(async (args) => {
      const now = Date.now();
      const data = await ctx.client.get<{ resource_pack_subscribe_infos?: ResourcePack[] }>(
        HELPER_ENDPOINTS.account_costs,
        {
          start_time: args.start_time ?? now - 90 * DAY_MS,
          end_time: args.end_time ?? now,
          resource_pack_name: args.resource_pack_name,
        },
      );

      const packs = data.resource_pack_subscribe_infos ?? [];
      if (!packs.length) return text("No resource packages found in this time window.");

      let totalRemaining = 0;
      const lines = packs.map((p) => {
        totalRemaining += p.remaining_quantity ?? 0;
        const expires = p.invalid_time ? new Date(p.invalid_time).toISOString().slice(0, 10) : "?";
        return `- ${p.resource_pack_name} [${p.status}] — ${p.remaining_quantity}/${p.total_quantity} remaining, expires ${expires}`;
      });
      return text(
        `Resource packages (${packs.length}); total remaining ≈ ${totalRemaining}:\n${lines.join("\n")}`,
      );
    }),
  );
}
