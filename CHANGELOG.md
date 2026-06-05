# Changelog

## 6.0.0

Ground-up rewrite tracking the current Kling Open API (Kling 3.0 / native-4K era).

### Added
- **37 tools** covering the full current Kling surface: text/image-to-video, Video Omni,
  reference-to-video, motion control, multi-element video (+ interactive selection),
  video extension, video effects, lip-sync, avatar, text/video-to-audio, TTS, voice
  cloning, image generation/omni/reference, image expansion, AI multi-shot, image
  recognition, custom elements, virtual try-on, and account balance.
- Latest models: `kling-v3`, `kling-v3-omni`, `kling-video-o1`, `kling-v2-6`,
  `kling-v2-5-turbo`, `kling-v2-1`/`-master`, plus `kling-image-o1` and Kolors try-on v1/v1.5.
- Generic `kling_wait_for_task` / `kling_query_task` / `kling_list_tasks` that work for
  every capability via a central endpoint map, plus `kling_download_result`.
- Local files and `file://` URLs are encoded to **bare Base64** (no `data:` prefix) and
  sent directly to Kling — no third-party upload bucket.
- Zod-validated inputs for every tool; Kling service-code → human-readable error hints.
- Runtime tests: in-memory tool-registration smoke test (`npm test`) and a real-stdio
  end-to-end handshake test (`npm run test:e2e`).

### Changed / fixed (vs. the original `mcp-kling`)
- Updated all endpoint paths to the current API (e.g. `/v1/images/generations`,
  `/v1/videos/video-extend`, `/v1/images/kolors-virtual-try-on`, `/v1/videos/advanced-lip-sync`).
- Diagnostics now go to **stderr only**; stdout carries pure JSON-RPC (the previous
  server logged to stdout, which can corrupt the MCP stream).
- Replaced axios with native `fetch`; trimmed dependencies to `@modelcontextprotocol/sdk`,
  `jose`, and `zod`.
- Per-request short-lived JWT (HS256, `exp +30m`, `nbf -5s`).
