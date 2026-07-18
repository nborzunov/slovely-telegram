export const LEVELS = ["beginner", "intermediate", "advanced", "native"] as const;
export const LEARNER_LEVELS = ["beginner", "intermediate", "advanced"] as const;
export const CORRECTION_MODES = ["comprehensive", "critical"] as const;
export const REPLY_MODES = ["voice", "text"] as const;
export const VOICE_SPEEDS = ["slow", "normal", "fast"] as const;
export const PRONOUNS = ["he", "she", "they"] as const;
export const PRACTICE_TOPICS = ["everyday", "food", "shopping", "housing", "work", "health"] as const;
export const TOPICS = [
  "everyday",
  "shopping",
  "housing",
  "work",
  "official",
  "health",
  "food",
  "social",
  "studies",
  "hobbies",
] as const;
export const UI_LANGUAGES = ["en", "ru"] as const;

export type Level = (typeof LEVELS)[number];
export type CorrectionMode = (typeof CORRECTION_MODES)[number];
export type ReplyMode = (typeof REPLY_MODES)[number];
export type VoiceSpeed = (typeof VOICE_SPEEDS)[number];
export type Pronouns = (typeof PRONOUNS)[number];
export type Topic = (typeof TOPICS)[number];

export const MAX_VOICE_DURATION_SECONDS = 60;
export const CUSTOM_TOPIC_MAX_LENGTH = 200;
export const PENDING_AWAITING_CUSTOM_TOPIC = "awaiting_custom_topic";

export function defaultCorrectionMode(level: Level): CorrectionMode {
  return level === "beginner" || level === "intermediate" ? "comprehensive" : "critical";
}

export function voiceSpeedValue(speed: VoiceSpeed): number {
  return 0.9 * ({ slow: 0.9, normal: 1, fast: 1.1 } satisfies Record<VoiceSpeed, number>)[speed];
}
