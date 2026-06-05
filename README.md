# mcp-kling

<p align="center">
  <a href="https://opensource.org/licenses/MIT"><img src="https://img.shields.io/badge/license-MIT-green.svg" alt="MIT License"></a>
  <img src="https://img.shields.io/badge/node-%E2%89%A5%2018-339933?logo=node.js&logoColor=white" alt="Node >= 18">
  <img src="https://img.shields.io/badge/TypeScript-strict-3178C6?logo=typescript&logoColor=white" alt="TypeScript strict">
  <a href="https://modelcontextprotocol.io"><img src="https://img.shields.io/badge/MCP-server-111111" alt="MCP server"></a>
  <img src="https://img.shields.io/badge/Kling-v3%20%C2%B7%20v2.5%20%C2%B7%20o1-FF5A5F" alt="Kling models">
</p>

**The complete Model Context Protocol (MCP) server for [Kling AI](https://kling.ai).**

Drive Kling's entire creative API — video, image, audio, avatars, lip-sync, and virtual try-on — directly from Claude, Cursor, or any MCP client. Built for the **latest Kling models**: `kling-v3`, `kling-v3-omni`, `kling-video-o1`, `kling-v2-6`, `kling-v2-5-turbo`, `kling-v2-1`, down to `kling-v1`.

> A ground-up v6 rewrite tracking the current Kling Open API (Kling 3.0 native 4K era). Builds on the original [`mcp-kling`](https://github.com/199-biotechnologies/mcp-kling) by Boris Djordjevic & the 199 Longevity team.

## Why this server

- **Current, not stale.** Tracks today's endpoints (`/v1/videos/text2video`, `/v1/images/generations`, `/v1/videos/advanced-lip-sync`, `/v1/images/kolors-virtual-try-on`, …) and model names (`kling-v3`, `kling-v2-5-turbo`, …). Older servers stop at `kling-v2-master` and pre-rename paths.
- **No third-party uploads.** Local files and `file://` URLs are encoded to Base64 and sent straight to Kling — they never touch any intermediary bucket. `http(s)` URLs pass through untouched.
- **Protocol-safe.** All diagnostics go to **stderr**; stdout carries only JSON-RPC (a common bug in other servers corrupts the stream by logging to stdout).
- **One polling model.** Every generation tool returns a `task_id`; a single `kling_wait_for_task` (or `kling_query_task`) retrieves the result for any capability — with optional auto-download.
- **Typed & validated.** Zod input schemas for every tool, friendly Kling service-code error messages (e.g. `1103 → your account lacks access to this model`).

## Quick start

### 1 · Prerequisites
- **Node.js ≥ 18** (uses native `fetch`; developed on Node 22).
- A Kling **Access Key** + **Secret Key** from the [Kling developer console](https://app.klingai.com/global/dev/api-key).
  > 💡 API usage is billed **separately** from the consumer Kling app. Buy a **prepaid resource pack** or enable **postpaid** in the dev console, or generation calls return error `1102`.

### 2 · Install & build
```bash
git clone https://github.com/aadityasp/mcp-kling.git
cd mcp-kling
npm install
npm run build      # compiles TypeScript to dist/
```

### 3 · Connect it to your assistant

<details open>
<summary><b>Claude Code (CLI)</b> — recommended</summary>

```bash
claude mcp add kling \
  -e KLING_ACCESS_KEY=your_access_key \
  -e KLING_SECRET_KEY=your_secret_key \
  -- node /absolute/path/to/mcp-kling/dist/index.js
```
Start `claude` and try: *"List my Kling tools"* or *"Check my Kling balance."*
</details>

<details>
<summary><b>Claude Desktop</b></summary>

Edit `~/Library/Application Support/Claude/claude_desktop_config.json` (macOS) or
`%APPDATA%\Claude\claude_desktop_config.json` (Windows), then restart Claude Desktop:

```json
{
  "mcpServers": {
    "kling": {
      "command": "node",
      "args": ["/absolute/path/to/mcp-kling/dist/index.js"],
      "env": {
        "KLING_ACCESS_KEY": "your_access_key",
        "KLING_SECRET_KEY": "your_secret_key",
        "KLING_OUTPUT_DIR": "/Users/you/Downloads/kling-output"
      }
    }
  }
}
```
The 🔌 (tools) menu will list the Kling tools.
</details>

<details>
<summary><b>Cursor</b></summary>

Add to `~/.cursor/mcp.json` (global) or `.cursor/mcp.json` (per-project):

```json
{
  "mcpServers": {
    "kling": {
      "command": "node",
      "args": ["/absolute/path/to/mcp-kling/dist/index.js"],
      "env": { "KLING_ACCESS_KEY": "your_access_key", "KLING_SECRET_KEY": "your_secret_key" }
    }
  }
}
```
</details>

### 4 · Verify
```bash
npm test           # in-memory: registers all 37 tools, validates every schema
npm run test:e2e   # spawns the built server over stdio and lists tools
```
Or just ask your assistant: *"Use Kling to generate a 5-second video of a fox running through snow, then wait for it and download it."*

### Environment variables

| Variable | Required | Default | Description |
| --- | --- | --- | --- |
| `KLING_ACCESS_KEY` | ✅ | — | Kling API access key |
| `KLING_SECRET_KEY` | ✅ | — | Kling API secret key |
| `KLING_BASE_URL` | | `https://api-singapore.klingai.com` | API base (use `https://api-beijing.klingai.com` for mainland China) |
| `KLING_OUTPUT_DIR` | | `./kling-output` | Where downloaded results are saved |
| `KLING_TIMEOUT_MS` | | `60000` | Per-request timeout |
| `KLING_AUTO_DOWNLOAD` | | `false` | Reserved for future auto-download on completion |

Local dev: `npm run dev` (loads `.env` via `node --env-file`).

## Tools

Every generation tool returns a `task_id`. Retrieve results with **`kling_wait_for_task`** / **`kling_query_task`** using the matching `kind`.

### Video generation
| Tool | Kind | Notes |
| --- | --- | --- |
| `kling_text_to_video` | `text_to_video` | Single- & multi-shot, camera control, 3–15s |
| `kling_image_to_video` | `image_to_video` | Start/end frames, motion-brush masks, elements & voices |
| `kling_omni_video` | `omni_video` | Omni models (`kling-video-o1`, `kling-v3-omni`) — reference video, elements, multi-shot |
| `kling_reference_to_video` | `multi_image_to_video` | Multiple reference images → video |
| `kling_motion_control` | `motion_control` | Controllable motion (`kling-v2-6`, `kling-v3`) |
| `kling_multi_elements_to_video` (+ selection helpers) | `multi_elements` | Element-driven video + interactive mask selection |
| `kling_extend_video` | `extend_video` | Continue an existing Kling video |
| `kling_video_effects` | `video_effects` | Preset effects (hug, kiss, squish, …) |

### Avatar & lip-sync
| Tool | Kind | Notes |
| --- | --- | --- |
| `kling_lip_sync` | `lip_sync` | Drive mouth from TTS text or audio |
| `kling_avatar` | `avatar` | Digital-human broadcast video from one photo |
| `kling_identify_face` | _(sync)_ | Detect faces in a video before lip-sync |

### Audio
| Tool | Kind | Notes |
| --- | --- | --- |
| `kling_text_to_audio` | `text_to_audio` | Sound/music from a prompt |
| `kling_video_to_audio` | `video_to_audio` | Generate audio for a video |
| `kling_text_to_speech` | `text_to_speech` | TTS with selectable voices |
| `kling_create_custom_voice` | `custom_voice` | Clone a voice from a sample |
| `kling_list_voices`, `kling_delete_custom_voice` | _(sync)_ | Manage voices |

### Image
| Tool | Kind | Notes |
| --- | --- | --- |
| `kling_image_generation` | `image_generation` | Text → image |
| `kling_omni_image` | `omni_image` | Omni image models, multi-image input |
| `kling_reference_to_image` | `multi_image_to_image` | Reference images → image |
| `kling_extend_image` | `image_expand` | Outpaint / expand an image |
| `kling_ai_multi_shot` | `ai_multi_shot` | Multi-shot image set |
| `kling_image_recognize` | _(sync)_ | Image understanding / captioning |
| `kling_create_custom_element`, `kling_list_elements`, `kling_delete_element` | `custom_element` / sync | Reusable character elements |

### Virtual try-on
| Tool | Kind | Notes |
| --- | --- | --- |
| `kling_virtual_try_on` | `virtual_try_on` | Put garment(s) on a person (Kolors) |

### Utility
| Tool | Notes |
| --- | --- |
| `kling_wait_for_task` | Poll any task to completion; optional download |
| `kling_query_task` | One-shot status + result URLs |
| `kling_list_tasks` | List recent tasks of a kind |
| `kling_download_result` | Save a result URL locally |
| `kling_account_balance` | Resource packages & remaining credits |

## Example

```
You: Make a 10-second cinematic video of a fox running through snow, then save it.

Claude:
  → kling_text_to_video { prompt: "...", model_name: "kling-v2-5-turbo", duration: "10", mode: "pro" }
     ✅ task_id: abc123
  → kling_wait_for_task { kind: "text_to_video", task_id: "abc123", download: true }
     status: succeed
     results: - video: https://...  (10s)
     Saved: /Users/you/Downloads/kling-output/text_to_video-abc123-0.mp4
```

## Media inputs

Any media field accepts:
- a public `http(s)://` URL (passed through),
- a local file path or `file://` URL (read and Base64-encoded — never uploaded elsewhere),
- a `data:` URI (decoded to bare Base64).

Per Kling: images `.jpg/.jpeg/.png` ≤ 10MB, min 300px, aspect 1:2.5–2.5:1; result URLs expire **30 days** after generation.

## Notes

- **Model access**: newer models may require specific plan access; an unauthorized model returns service code `1103`.
- **Concurrency**: limits are account-level by resource-pack type; exceeding them returns `1303` — back off and retry.
- **cfg_scale**: `kling-v2.x` models ignore it.

## Contributing

Issues and PRs are welcome — new endpoints, model updates, and bug fixes especially. Run `npm run typecheck && npm test` before opening a PR.

## Disclaimer

Independent, community-built client for the Kling API. **Not affiliated with, endorsed by, or operated by** Kling AI or Kuaishou; "Kling" belongs to its respective owner. Your use of the Kling API is governed by Kling's own terms and pricing.

## License

MIT — see [LICENSE](./LICENSE). Builds on the original [`mcp-kling`](https://github.com/199-biotechnologies/mcp-kling) by Boris Djordjevic & the 199 Longevity team (also MIT).
