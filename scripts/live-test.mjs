/**
 * Live test against the real Kling API. Drives the BUILT server over stdio like
 * a real MCP client. Credentials come from the environment (KLING_ACCESS_KEY /
 * KLING_SECRET_KEY) — never hard-coded or printed.
 *
 * Usage:
 *   node scripts/live-test.mjs balance
 *   node scripts/live-test.mjs call <tool_name> '<json-args>'
 *   node scripts/live-test.mjs gen-video '<prompt>' [model] [duration] [mode]
 */
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

if (!process.env.KLING_ACCESS_KEY || !process.env.KLING_SECRET_KEY) {
  console.error("KLING_ACCESS_KEY / KLING_SECRET_KEY not set in environment.");
  process.exit(2);
}

const transport = new StdioClientTransport({
  command: "node",
  args: ["dist/index.js"],
  env: { ...process.env },
  stderr: "inherit",
});
const client = new Client({ name: "live-test", version: "0.0.0" });
await client.connect(transport);

function showResult(label, res) {
  const txt = (res.content ?? []).map((c) => (c.type === "text" ? c.text : `[${c.type}]`)).join("\n");
  console.log(`\n===== ${label} ${res.isError ? "(isError)" : ""} =====\n${txt}`);
  return txt;
}

async function call(name, args = {}) {
  return client.callTool({ name, arguments: args });
}

const [mode, ...rest] = process.argv.slice(2);

try {
  if (mode === "balance") {
    showResult("kling_account_balance", await call("kling_account_balance", {}));
  } else if (mode === "call") {
    const [tool, json] = rest;
    showResult(tool, await call(tool, json ? JSON.parse(json) : {}));
  } else if (mode === "gen-video") {
    const [prompt, model = "kling-v2-5-turbo", duration = "5", vmode = "std"] = rest;
    const sub = await call("kling_text_to_video", {
      prompt,
      model_name: model,
      duration,
      mode: vmode,
    });
    const subTxt = showResult("submit kling_text_to_video", sub);
    const m = /task_id:\s*(\S+)/.exec(subTxt);
    if (sub.isError || !m) {
      console.error("\nSubmit failed; not polling.");
    } else {
      const taskId = m[1];
      console.log(`\nPolling task ${taskId} (this can take a few minutes)...`);
      showResult(
        "kling_wait_for_task",
        await call("kling_wait_for_task", {
          kind: "text_to_video",
          task_id: taskId,
          timeout_seconds: 600,
          poll_interval_seconds: 10,
          download: true,
        }),
      );
    }
  } else {
    console.error("unknown mode:", mode);
    process.exitCode = 2;
  }
} finally {
  await client.close();
}
