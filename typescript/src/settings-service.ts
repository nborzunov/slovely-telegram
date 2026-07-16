import {
  CORRECTION_MODES,
  LEVELS,
  PRONOUNS,
  REPLY_MODES,
  TOPICS,
  VOICE_SPEEDS,
  defaultCorrectionMode,
  type CorrectionMode,
} from "./constants.js";
import type { UserSettings } from "./models.js";
import type { RestClient } from "./rest-client.js";

function member<T extends readonly string[]>(values: T, value: string, label: string): T[number] {
  if (!values.includes(value)) throw new Error(`Invalid ${label}: ${value}`);
  return value;
}

export class SettingsService {
  constructor(private readonly rest: RestClient) {}

  get(userId: number): Promise<UserSettings> {
    return this.rest.getSettings(userId);
  }

  effectiveCorrectionMode(settings: UserSettings): CorrectionMode {
    return settings.corrections ?? defaultCorrectionMode(settings.level);
  }

  setLevel(userId: number, value: string): Promise<UserSettings> {
    const level = member(LEVELS, value, "level");
    return this.rest.patchSettings(userId, { level });
  }

  setTopic(userId: number, value: string): Promise<UserSettings> {
    const topic = member(TOPICS, value, "topic");
    return this.rest.patchSettings(userId, { topic, session_topic_text: null });
  }

  setCorrections(userId: number, value: string): Promise<UserSettings> {
    const corrections = member(CORRECTION_MODES, value, "correction mode");
    return this.rest.patchSettings(userId, { corrections, corrections_explicit: true });
  }

  setReplyMode(userId: number, value: string): Promise<UserSettings> {
    const reply_mode = member(REPLY_MODES, value, "reply mode");
    return this.rest.patchSettings(userId, { reply_mode });
  }

  setVoiceSpeed(userId: number, value: string): Promise<UserSettings> {
    const voice_speed = member(VOICE_SPEEDS, value, "voice speed");
    return this.rest.patchSettings(userId, { voice_speed });
  }

  setPronouns(userId: number, value: string): Promise<UserSettings> {
    const pronouns = member(PRONOUNS, value, "pronouns");
    return this.rest.patchSettings(userId, { pronouns });
  }

  beginCustomTopic(userId: number): Promise<UserSettings> {
    return this.rest.patchSettings(userId, { pending_action: "awaiting_custom_topic" });
  }

  setCustomTopic(userId: number, text: string): Promise<UserSettings> {
    const value = text.trim();
    if (!value || value.length > 200) throw new Error("Invalid custom topic");
    return this.rest.patchSettings(userId, {
      session_topic_text: value,
      pending_action: null,
    });
  }

  setExplanationsInYourLanguage(userId: number, enabled: boolean): Promise<UserSettings> {
    return this.rest.patchSettings(userId, { explanations_in_your_language: enabled });
  }
}
