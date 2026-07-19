import { InlineKeyboard } from "grammy";

import {
  CORRECTION_MODES,
  LEARNER_LEVELS,
  PRACTICE_TOPICS,
  PRONOUNS,
  REPLY_MODES,
  UI_LANGUAGES,
  VOICE_SPEEDS,
} from "./constants.js";
import type { Translator } from "./translator.js";

export function optionKeyboard(
  translator: Translator,
  language: string,
  namespace: string,
  values: readonly string[],
  callbackNamespace = namespace,
): InlineKeyboard {
  const keyboard = new InlineKeyboard();
  values.forEach((value, index) => {
    keyboard.text(translator.t(language, `${namespace}.${value}`), `${callbackNamespace}:${value}`);
    if (index % 2 === 1 && index < values.length - 1) keyboard.row();
  });
  return keyboard;
}

export const learnerLevelKeyboard = (t: Translator, lang: string) =>
  optionKeyboard(t, lang, "levels", LEARNER_LEVELS, "level");
export const practiceTopicKeyboard = (t: Translator, lang: string) =>
  optionKeyboard(t, lang, "topics", PRACTICE_TOPICS, "topic")
    .row()
    .text(t.t(lang, "topics.custom"), "topic_custom");
export const correctionsKeyboard = (t: Translator, lang: string) =>
  optionKeyboard(t, lang, "corrections", CORRECTION_MODES);
export const replyModeKeyboard = (t: Translator, lang: string) =>
  optionKeyboard(t, lang, "reply_mode", REPLY_MODES);
export const voiceSpeedKeyboard = (t: Translator, lang: string) =>
  optionKeyboard(t, lang, "voice_speed", VOICE_SPEEDS);
export const pronounsKeyboard = (t: Translator, lang: string) =>
  optionKeyboard(t, lang, "pronouns", PRONOUNS);
export const languageKeyboard = (t: Translator, lang = "en") =>
  optionKeyboard(t, lang, "language", UI_LANGUAGES, "ui_lang");
export const settingsKeyboard = (t: Translator, lang: string) =>
  new InlineKeyboard()
    .text(t.t(lang, "settings.interface_language"), "settings:language")
    .row()
    .text(t.t(lang, "settings.level"), "settings:level")
    .row()
    .text(t.t(lang, "settings.pronouns"), "settings:pronouns")
    .row()
    .text(t.t(lang, "settings.new_conversation"), "settings:new_conversation")
    .row()
    .text(t.t(lang, "settings.advanced"), "settings:advanced");
export const advancedSettingsKeyboard = (t: Translator, lang: string) =>
  new InlineKeyboard()
    .text(t.t(lang, "reply_mode.choose"), "settings:reply_mode")
    .row()
    .text(t.t(lang, "voice_speed.choose"), "settings:voice_speed")
    .row()
    .text(t.t(lang, "settings.explanations"), "settings:explanations");
