import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import {
  type ToolContext,
  handler,
  submitTask,
  resolveMediaField,
  resolveMediaList,
} from "./_shared.js";
import { cfgScale, watermarkInfo, callbackUrl, externalTaskId } from "../kling/schemas.js";

const IMAGE_MAX_BYTES = 10 * 1024 * 1024; // 10MB per the video-effects spec

/**
 * The 273 video-effect scenes, verbatim from the Video Effects spec.
 * Most are single-image scenes (provide one `image`); 15 are dual-character /
 * dual-image scenes that require exactly two images (`image_list`).
 */
const EFFECT_SCENES = [
  "tennis_trend", "tennis_trend_9_16", "football_live_9_16", "whirling_beverage", "f1_live",
  "football_live", "spielberg_transition", "korean_baseball_9_16", "korean_baseball", "pet_skateboard",
  "daily_ootd", "tiny_beast_printer", "landmark_reveal", "winter_charm", "flash_ride",
  "maestro_of_magic", "magic_carpet_ride", "good_luck_spirit", "shooting_star", "sparkler_wand",
  "sovereign_scepter", "dirt_rush", "return_of_the_king", "dance_with_dragon", "minimalist_light",
  "martial_meow", "sassy_shake", "knock_at_a_door_revenge", "palm_sized_figure_pro", "prank_box",
  "perler_beads", "spring_bloom", "toss_run", "switch_to_silk", "get_rich_quick",
  "make_it_rain", "twist_shake", "the_hip_sway", "send_my_love", "funky_martian",
  "wealth_drive", "the_high_kick", "the_exercise", "lucky_veggie", "studio_look",
  "flash_drive", "shush_my_dreams", "french_elegance", "finger_swipe", "advent_of_flora",
  "smooth_transition", "kiss_pro", "raid_check", "snow_night_kiss", "eternal_kiss",
  "fortune_in_motion", "chinese_trend", "sedan_chair_dance", "skyfall", "good_luck_dance",
  "laicai_dance", "yangge_dance", "color_mixing", "palm_sized_figure", "lantern_festival_cuju",
  "unique_firework", "unique_spring_couplets", "horse_mask", "fortune_knocks_cartoon", "tangyuan_to_animal",
  "hot_feet_dance", "swag_dance", "pigeon_dance", "bloodline_dance", "chanel_dance",
  "cute_dance", "love_theme_song", "pumpitup_dance", "city_to_village", "fortune_god_transform",
  "new_year_feast", "ring_in_new", "horse_year_firework", "crystal_horse", "lateral_shift_transition",
  "drunk_dance", "drunk_dance_pet", "daoma_dance", "bouncy_dance", "smooth_sailing_dance",
  "new_year_greeting", "lion_dance", "prosperity", "great_success", "golden_horse_fortune",
  "red_packet_box", "lucky_horse_year", "lucky_red_packet", "lucky_money_come", "lion_dance_pet",
  "dumpling_making_pet", "fish_making_pet", "pet_red_packet", "lantern_glow", "expression_challenge",
  "overdrive", "heart_gesture_dance", "poping", "martial_arts", "running",
  "nezha", "motorcycle_dance", "subject_3_dance", "ghost_step_dance", "phantom_jewel",
  "zoom_out", "cheers_2026", "fight_pro", "hug_pro", "heart_gesture_pro",
  "dollar_rain_pro", "pet_bee_pro", "countdown_teleport", "santa_random_surprise", "magic_match_tree",
  "bullet_time_360", "happy_birthday", "birthday_star", "thumbs_up_pro", "tiger_hug_pro",
  "pet_lion_pro", "surprise_bouquet", "bouquet_drop", "3d_cartoon_1_pro", "firework_2026",
  "glamour_photo_shoot", "box_of_joy", "first_toast_of_the_year", "my_santa_pic", "santa_gift",
  "steampunk_christmas", "snowglobe", "christmas_photo_shoot", "ornament_crash", "santa_express",
  "instant_christmas", "particle_santa_surround", "coronation_of_frost", "building_sweater", "spark_in_the_snow",
  "scarlet_and_snow", "cozy_toon_wrap", "bullet_time_lite", "magic_cloak", "balloon_parade",
  "jumping_ginger_joy", "bullet_time", "c4d_cartoon_pro", "pure_white_wings", "black_wings",
  "golden_wing", "pink_pink_wings", "venomous_spider", "throne_of_king", "luminous_elf",
  "woodland_elf", "japanese_anime_1", "american_comics", "guardian_spirit", "swish_swish",
  "snowboarding", "witch_transform", "vampire_transform", "pumpkin_head_transform", "demon_transform",
  "mummy_transform", "zombie_transform", "cute_pumpkin_transform", "cute_ghost_transform", "knock_knock_halloween",
  "halloween_escape", "baseball", "inner_voice", "a_list_look", "memory_alive",
  "trampoline", "trampoline_night", "pucker_up", "guess_what", "feed_mooncake",
  "rampage_ape", "flyer", "dishwasher", "pet_chinese_opera", "magic_fireball",
  "gallery_ring", "pet_moto_rider", "muscle_pet", "squeeze_scream", "pet_delivery",
  "running_man", "disappear", "mythic_style", "steampunk", "3d_cartoon_2",
  "eagle_snatch", "hug_from_past", "firework", "media_interview", "pet_chef",
  "santa_gifts", "santa_hug", "heart_gesture_1", "pet_wizard", "smoke_smoke",
  "instant_kid", "dollar_rain", "cry_cry", "building_collapse", "gun_shot",
  "mushroom", "double_gun", "pet_warrior", "lightning_power", "jesus_hug",
  "shark_alert", "long_hair", "lie_flat", "polar_bear_hug", "brown_bear_hug",
  "jazz_jazz", "office_escape_plow", "fly_fly", "watermelon_bomb", "pet_dance",
  "boss_coming", "wool_curly", "pet_bee", "marry_me", "swing_swing",
  "day_to_night", "piggy_morph", "wig_out", "car_explosion", "ski_ski",
  "siblings", "construction_worker", "let's_ride", "snatched", "magic_broom",
  "felt_felt", "jumpdrop", "surfsurf", "fairy_wing", "angel_wing",
  "dark_wing", "skateskate", "plushcut", "jelly_press", "jelly_slice",
  "jelly_squish", "jelly_jiggle", "pixelpixel", "yearbook", "instant_film",
  "anime_figure", "rocketrocket", "bloombloom", "dizzydizzy", "fuzzyfuzzy",
  "squish", "expansion", "emoji",
] as const;

/**
 * The 15 dual-image / dual-character scenes that require EXACTLY two images
 * (input.images, first = left, second = right of the composite). Every other
 * scene is a single-image effect requiring exactly one image (input.image).
 */
const DUAL_IMAGE_SCENES: ReadonlySet<string> = new Set([
  "pet_skateboard",
  "daily_ootd",
  "toss_run",
  "switch_to_silk",
  "studio_look",
  "french_elegance",
  "finger_swipe",
  "smooth_transition",
  "kiss_pro",
  "snow_night_kiss",
  "eternal_kiss",
  "cheers_2026",
  "fight_pro",
  "hug_pro",
  "heart_gesture_pro",
]);

/**
 * Video editing on existing Kling content:
 *   1. kling_extend_video — lengthen a previously generated video by 4–5s.
 *   2. kling_video_effects — apply one of 273 special-effect scenes to image(s).
 */
export function registerVideoEditTools(server: McpServer, ctx: ToolContext): void {
  server.registerTool(
    "kling_extend_video",
    {
      title: "Kling — Extend Video",
      description:
        "Continue / lengthen a previously Kling-generated video by 4–5 seconds. Pass the source video's " +
        "video_id (from a text-to-video, image-to-video, or earlier extend-video result). The model and mode " +
        "are NOT selectable — they are inherited from the source video, so there is no model_name field. " +
        "Only videos generated by kling-v1, kling-v1-5, and kling-v1-6 can be extended; note kling-v1 does NOT " +
        "support negative_prompt or cfg_scale. The source video must be ≤3 minutes and not yet expired (Kling " +
        "deletes results 30 days after generation). Already-extended videos can be extended again, but the " +
        "cumulative total cannot exceed 3 minutes. Returns a task_id to poll.",
      inputSchema: {
        video_id: z
          .string()
          .describe(
            "ID of the source video to extend (from a prior text2video / image2video / video-extend result). " +
              "Must be ≤3 min, generated by kling-v1 / v1-5 / v1-6, and not older than 30 days.",
          ),
        prompt: z.string().max(2500).optional().describe("Text prompt for the continuation (≤2500 chars)."),
        negative_prompt: z
          .string()
          .max(2500)
          .optional()
          .describe("What to avoid (≤2500 chars). NOT supported when the source video was made with kling-v1."),
        cfg_scale: cfgScale,
        watermark_info: watermarkInfo,
        callback_url: callbackUrl,
        external_task_id: externalTaskId,
      },
      annotations: { title: "Kling — Extend Video", readOnlyHint: false, openWorldHint: true },
    },
    handler(async (args) => {
      const body: Record<string, unknown> = {
        video_id: args.video_id,
        prompt: args.prompt,
        negative_prompt: args.negative_prompt,
        cfg_scale: args.cfg_scale,
        watermark_info: args.watermark_info,
        callback_url: args.callback_url,
        external_task_id: args.external_task_id,
      };
      return submitTask(ctx, "extend_video", body, { label: "extend video" });
    }),
  );

  server.registerTool(
    "kling_video_effects",
    {
      title: "Kling — Video Effects",
      description:
        "Apply one of 273 special-effect scenes to a still image (or a pair of portraits) to produce a short " +
        "video. Choose the scene via effect_scene. Most scenes are single-image: provide exactly one `image`. " +
        "The 15 dual-character / composite scenes (pet_skateboard, daily_ootd, toss_run, switch_to_silk, " +
        "studio_look, french_elegance, finger_swipe, smooth_transition, kiss_pro, snow_night_kiss, eternal_kiss, " +
        "cheers_2026, fight_pro, hug_pro, heart_gesture_pro) require exactly two images via `image_list` (first = " +
        "left, second = right of the composite). Images must be .jpg/.jpeg/.png, ≤10MB, ≥300px, aspect ratio " +
        "1:2.5–2.5:1. Local file paths and file:// URLs auto-encode to Base64; http(s) URLs pass through. " +
        "There is no model_name or duration field on this endpoint. Returns a task_id to poll.",
      inputSchema: {
        effect_scene: z
          .enum(EFFECT_SCENES)
          .describe(
            "Effect scene name (273 available). 15 dual-image scenes (e.g. hug_pro, kiss_pro, heart_gesture_pro, " +
              "fight_pro, smooth_transition) need image_list of length 2; all others need a single image.",
          ),
        image: z
          .string()
          .optional()
          .describe(
            "Single reference image (URL / local path / data URI) for single-image effects. .jpg/.jpeg/.png, " +
              "≤10MB, ≥300px, aspect 1:2.5–2.5:1. Required for single-image scenes; mutually exclusive with image_list.",
          ),
        image_list: z
          .array(z.string())
          .length(2)
          .optional()
          .describe(
            "Exactly two reference images (URLs / local paths / data URIs) for dual-image / dual-character scenes. " +
              "image_list[0] = left, image_list[1] = right of the composite. Required for dual-image scenes; " +
              "mutually exclusive with image.",
          ),
        watermark_info: watermarkInfo,
        callback_url: callbackUrl,
        external_task_id: externalTaskId,
      },
      annotations: { title: "Kling — Video Effects", readOnlyHint: false, openWorldHint: true },
    },
    handler(async (args) => {
      const isDual = DUAL_IMAGE_SCENES.has(args.effect_scene);

      if (isDual) {
        if (!args.image_list || args.image_list.length !== 2) {
          throw new Error(
            `Effect scene "${args.effect_scene}" is a dual-image effect: provide image_list with exactly 2 images.`,
          );
        }
        if (args.image) {
          throw new Error(
            `Effect scene "${args.effect_scene}" uses image_list (2 images), not a single image. Omit \`image\`.`,
          );
        }
      } else {
        if (!args.image) {
          throw new Error(
            `Effect scene "${args.effect_scene}" is a single-image effect: provide exactly one \`image\`.`,
          );
        }
        if (args.image_list) {
          throw new Error(
            `Effect scene "${args.effect_scene}" uses a single \`image\`, not image_list. Omit \`image_list\`.`,
          );
        }
      }

      const input: Record<string, unknown> = {};
      if (isDual && args.image_list) {
        input.images = await resolveMediaList(args.image_list, { maxBytes: IMAGE_MAX_BYTES });
      } else if (args.image) {
        input.image = await resolveMediaField(args.image, { maxBytes: IMAGE_MAX_BYTES });
      }

      const body: Record<string, unknown> = {
        effect_scene: args.effect_scene,
        input,
        watermark_info: args.watermark_info,
        callback_url: args.callback_url,
        external_task_id: args.external_task_id,
      };
      return submitTask(ctx, "video_effects", body, { label: "video effects" });
    }),
  );
}
