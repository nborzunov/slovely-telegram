import { InlineKeyboard } from "grammy";

import {
  CORRECTION_MODES,
  LEVELS,
  PRONOUNS,
  REPLY_MODES,
  TOPICS,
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
    if (index % 2 === 1) keyboard.row();
  });
  return keyboard;
}

export const levelKeyboard = (t: Translator, lang: string) =>
  optionKeyboard(t, lang, "levels", LEVELS, "level");
export const topicKeyboard = (t: Translator, lang: string) =>
  optionKeyboard(t, lang, "topics", TOPICS, "topic")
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
