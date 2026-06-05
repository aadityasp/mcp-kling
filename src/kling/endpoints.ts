/**
 * Single source of truth for Kling task endpoints.
 *
 * Every "generation" capability follows the same async pattern:
 *   POST  <create>        -> { task_id }
 *   GET   <create>/{id}   -> task with task_result
 *   GET   <create>        -> paginated list of tasks
 *
 * Tool modules reference these constants so paths are defined exactly once, and
 * the generic query/list/wait tools resolve any task kind through this map.
 */
export const TASK_ENDPOINTS = {
  // ── Video generation ──────────────────────────────────────────────
  text_to_video: "/v1/videos/text2video",
  image_to_video: "/v1/videos/image2video",
  omni_video: "/v1/videos/omni-video",
  multi_image_to_video: "/v1/videos/multi-image2video",
  motion_control: "/v1/videos/motion-control",
  multi_elements: "/v1/videos/multi-elements",
  extend_video: "/v1/videos/video-extend",
  video_effects: "/v1/videos/effects",
  // ── Avatar & lip-sync ─────────────────────────────────────────────
  lip_sync: "/v1/videos/advanced-lip-sync",
  avatar: "/v1/videos/avatar/image2video",
  // ── Audio ─────────────────────────────────────────────────────────
  text_to_audio: "/v1/audio/text-to-audio",
  video_to_audio: "/v1/audio/video-to-audio",
  text_to_speech: "/v1/audio/tts",
  custom_voice: "/v1/general/custom-voices",
  // ── Image generation & editing ────────────────────────────────────
  image_generation: "/v1/images/generations",
  omni_image: "/v1/images/omni-image",
  multi_image_to_image: "/v1/images/multi-image2image",
  image_expand: "/v1/images/editing/expand",
  ai_multi_shot: "/v1/general/ai-multi-shot",
  custom_element: "/v1/general/advanced-custom-elements",
  // ── Virtual try-on ────────────────────────────────────────────────
  virtual_try_on: "/v1/images/kolors-virtual-try-on",
} as const;

export type TaskKind = keyof typeof TASK_ENDPOINTS;

export const TASK_KINDS = Object.keys(TASK_ENDPOINTS) as [TaskKind, ...TaskKind[]];

/** Path to create a task of the given kind. */
export function createPath(kind: TaskKind): string {
  return TASK_ENDPOINTS[kind];
}

/** Path to query a single task by id. */
export function querySinglePath(kind: TaskKind, taskId: string): string {
  return `${TASK_ENDPOINTS[kind]}/${encodeURIComponent(taskId)}`;
}

/** Path to list tasks of the given kind (paginated). */
export function queryListPath(kind: TaskKind): string {
  return TASK_ENDPOINTS[kind];
}

/** Non-task helper endpoints (synchronous request/response, no polling). */
export const HELPER_ENDPOINTS = {
  // Lip-sync: detect faces in an uploaded video before driving them.
  identify_face: "/v1/videos/identify-face",
  // Image recognition / captioning.
  image_recognize: "/v1/videos/image-recognize",
  // Multi-element interactive selection workflow (image2video element masks).
  multi_elements_init_selection: "/v1/videos/multi-elements/init-selection",
  multi_elements_add_selection: "/v1/videos/multi-elements/add-selection",
  multi_elements_delete_selection: "/v1/videos/multi-elements/delete-selection",
  multi_elements_clear_selection: "/v1/videos/multi-elements/clear-selection",
  multi_elements_preview_selection: "/v1/videos/multi-elements/preview-selection",
  // Preset / managed voices & elements.
  presets_voices: "/v1/general/presets-voices",
  delete_voices: "/v1/general/delete-voices",
  presets_elements: "/v1/general/advanced-presets-elements",
  delete_elements: "/v1/general/delete-elements",
  // Account.
  account_costs: "/account/costs",
} as const;
