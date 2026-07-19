import { z } from "zod";

import {
  CORRECTION_MODES,
  LEVELS,
  PRONOUNS,
  REPLY_MODES,
  TOPICS,
  VOICE_SPEEDS,
} from "./constants.js";

export const mistakeSchema = z.object({
  span: z.string(),
  fix: z.string(),
  type: z.string(),
  explanation: z.string(),
  severity: z.enum(["critical", "minor"]),
  pattern: z.string().nullable().optional(),
});
export type Mistake = z.infer<typeof mistakeSchema>;

export const correctionSchema = z.object({
  original: z.string(),
  corrected: z.string(),
  mistakes: z.array(mistakeSchema).default([]),
  fluency_tip: z
    .object({
      span: z.string(),
      suggestion: z.string(),
      explanation: z.string(),
      pattern: z.string().nullable().optional(),
    })
    .nullable()
    .optional(),
  show_repeat_tip: z.boolean().default(false),
});
export type CorrectionResult = z.infer<typeof correctionSchema>;

export const userSettingsSchema = z.object({
  user_id: z.number().int(),
  level: z.enum(LEVELS).default("intermediate"),
  topic: z.enum(TOPICS).default("everyday"),
  corrections: z.enum(CORRECTION_MODES).nullable().default(null),
  corrections_explicit: z.boolean().default(false),
  reply_mode: z.enum(REPLY_MODES).default("voice"),
  voice_speed: z.enum(VOICE_SPEEDS).default("normal"),
  ui_lang: z.string().default("en"),
  explanation_lang: z.string().default("en"),
  explanations_in_your_language: z.boolean().default(true),
  pronouns: z.enum(PRONOUNS).nullable().default(null),
  session_topic_text: z.string().nullable().default(null),
  pending_action: z.string().nullable().default(null),
  awaiting_topic_change_opener: z.boolean().default(false),
});
export type UserSettings = z.infer<typeof userSettingsSchema>;

export const messageResponseSchema = z.object({
  correction: correctionSchema.nullable().default(null),
  correction_display: z.enum(["card", "none", "transcription", "unavailable"]).default("card"),
  reply: z.string().default(""),
  reply_audio_base64: z.string().nullable().optional(),
  tts_failed: z.boolean().default(false),
  timings: z.record(z.string(), z.number().nullable()).default({}),
  integration_errors: z
    .array(z.object({ step: z.string(), error: z.string(), traceback: z.string().default("") }))
    .default([]),
});
export type MessageResponse = z.infer<typeof messageResponseSchema>;

export const howToSayResponseSchema = z.object({
  query: z.string(),
  phrase_text: z.string(),
  translation: z.string(),
  examples: z.array(z.string()),
  card_html: z.string(),
});
export type HowToSayResponse = z.infer<typeof howToSayResponseSchema>;

export const accessInfoSchema = z.object({
  allowed: z.boolean(),
  reason: z.enum(["ok", "banned", "private", "rate_limited"]).default("ok"),
  reset_at: z.string().nullable().optional(),
  limit_window: z.enum(["short", "long"]).nullable().optional(),
  maintenance_message: z.string().default(""),
  rate_limit_short_count: z.number().int().default(50),
  rate_limit_short_hours: z.number().default(12),
  rate_limit_long_count: z.number().int().default(250),
  rate_limit_long_days: z.number().default(7),
});
export type AccessInfo = z.infer<typeof accessInfoSchema>;

export const featureDecisionSchema = z.object({
  feature_key: z.string(),
  enabled: z.boolean(),
  variant_key: z.string().nullable().optional(),
  experiment_key: z.string().nullable().optional(),
  assignment_id: z.number().int().nullable().optional(),
  reason: z.string(),
  tracking_context: z.record(z.string(), z.unknown()).default({}),
});
export type FeatureDecision = z.infer<typeof featureDecisionSchema>;
