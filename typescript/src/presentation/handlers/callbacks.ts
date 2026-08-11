import type { Bot } from "grammy";
import { InlineKeyboard } from "grammy";
import {
  languageKeyboard,
  learnerLevelKeyboard,
  pronounsKeyboard,
  practiceTopicKeyboard,
  replyModeKeyboard,
  settingsKeyboard,
  voiceSpeedKeyboard,
  advancedSettingsKeyboard,
} from "../keyboards.js";
import type { Dependencies } from "./shared.js";
import {
  authorize,
  startConversationReset,
  recordAnalyticsEvent,
  sendTopicOpener,
  applyCorrection,
  recentCorrections,
} from "./shared.js";

export function registerCallbacks(bot: Bot, dependencies: Dependencies) {
  const { rest, settings, translator } = dependencies;

  bot.callbackQuery("topic_custom", async (context) => {
    const userId = await authorize(context, rest);
    if (userId === null) return;
    const prefs = await settings.beginCustomTopic(userId);
    await context.answerCallbackQuery();
    await context.editMessageText(translator.t(prefs.ui_lang, "topics.custom_prompt"));
  });

  bot.callbackQuery(
    /^settings:(language|level|pronouns|advanced|reply_mode|voice_speed|explanations|new_conversation)$/,
    async (context) => {
      const userId = await authorize(context, rest);
      if (userId === null) return;
      await context.answerCallbackQuery();
      const prefs = await settings.get(userId);
      switch (context.match[1]) {
        case "language":
          await context.editMessageText(
            translator.t(prefs.ui_lang, "settings.interface_language"),
            {
              reply_markup: languageKeyboard(translator, prefs.ui_lang),
            },
          );
          return;
        case "level":
          await context.editMessageText(translator.t(prefs.ui_lang, "levels.choose"), {
            reply_markup: learnerLevelKeyboard(translator, prefs.ui_lang),
          });
          return;
        case "pronouns":
          await context.editMessageText(translator.t(prefs.ui_lang, "pronouns.choose"), {
            reply_markup: pronounsKeyboard(translator, prefs.ui_lang),
          });
          return;
        case "new_conversation":
          await startConversationReset(context, rest, translator, "edit");
          return;
        case "advanced":
          await recordAnalyticsEvent(rest, "bot.settings.advanced.opened", userId);
          await context.editMessageText(translator.t(prefs.ui_lang, "settings.advanced_title"), {
            reply_markup: advancedSettingsKeyboard(translator, prefs.ui_lang),
          });
          return;
        case "reply_mode":
          await recordAnalyticsEvent(rest, "bot.settings.reply_mode.opened", userId);
          await context.editMessageText(translator.t(prefs.ui_lang, "reply_mode.choose"), {
            reply_markup: replyModeKeyboard(translator, prefs.ui_lang),
          });
          return;
        case "voice_speed":
          await recordAnalyticsEvent(rest, "bot.settings.voice_speed.opened", userId);
          await context.editMessageText(translator.t(prefs.ui_lang, "voice_speed.choose"), {
            reply_markup: voiceSpeedKeyboard(translator, prefs.ui_lang),
          });
          return;
        case "explanations": {
          const nextValue = !prefs.explanations_in_your_language;
          const updated = await settings.setExplanationsInYourLanguage(userId, nextValue);
          await recordAnalyticsEvent(rest, "bot.settings.explanations.changed", userId);
          await context.editMessageText(
            translator.t(
              updated.ui_lang,
              updated.explanations_in_your_language
                ? "settings.explanations_set_on"
                : "settings.explanations_set_off",
            ),
            { reply_markup: advancedSettingsKeyboard(translator, updated.ui_lang) },
          );
          return;
        }
      }
    },
  );

  bot.callbackQuery(/^level:(.+)$/, async (context) => {
    const userId = await authorize(context, rest);
    if (userId === null) return;
    const prefs = await settings.setLevel(userId, context.match[1] ?? "");
    await context.answerCallbackQuery();
    if (prefs.pronouns === null) {
      await context.editMessageText(translator.t(prefs.ui_lang, "onboarding.choose_pronouns"), {
        reply_markup: pronounsKeyboard(translator, prefs.ui_lang),
      });
      return;
    }
    await context.editMessageText(
      translator.t(prefs.ui_lang, "settings.level_set", {
        level: translator.t(prefs.ui_lang, `levels.${prefs.level}`),
      }),
      { reply_markup: settingsKeyboard(translator, prefs.ui_lang) },
    );
  });

  bot.callbackQuery(/^topic:(.+)$/, async (context) => {
    const userId = await authorize(context, rest);
    if (userId === null) return;
    const prefs = await settings.setTopic(userId, context.match[1] ?? "");
    await context.answerCallbackQuery();
    await recordAnalyticsEvent(rest, "bot.topic.selected", userId);
    const topicLabel = translator.t(prefs.ui_lang, `topics.${prefs.topic}`);
    await context.editMessageText(
      translator.t(prefs.ui_lang, "settings.topic_set", { topic: topicLabel }),
    );
    await sendTopicOpener(context, rest, translator, prefs);
  });

  bot.callbackQuery(/^reply_mode:(.+)$/, async (context) => {
    const userId = await authorize(context, rest);
    if (userId === null) return;
    const prefs = await settings.setReplyMode(userId, context.match[1] ?? "");
    await context.answerCallbackQuery();
    await recordAnalyticsEvent(rest, "bot.settings.reply_mode.changed", userId);
    await context.editMessageText(
      translator.t(prefs.ui_lang, "settings.reply_mode_set", {
        mode: translator.t(prefs.ui_lang, `reply_mode.${prefs.reply_mode}`),
      }),
      { reply_markup: advancedSettingsKeyboard(translator, prefs.ui_lang) },
    );
  });

  bot.callbackQuery(/^voice_speed:(.+)$/, async (context) => {
    const userId = await authorize(context, rest);
    if (userId === null) return;
    const prefs = await settings.setVoiceSpeed(userId, context.match[1] ?? "");
    await context.answerCallbackQuery();
    await recordAnalyticsEvent(rest, "bot.settings.voice_speed.changed", userId);
    await context.editMessageText(
      translator.t(prefs.ui_lang, "settings.voice_speed_set", {
        speed: translator.t(prefs.ui_lang, `voice_speed.${prefs.voice_speed}`),
      }),
      { reply_markup: advancedSettingsKeyboard(translator, prefs.ui_lang) },
    );
  });

  bot.callbackQuery(/^pronouns:(.+)$/, async (context) => {
    const userId = await authorize(context, rest);
    if (userId === null) return;
    const before = await settings.get(userId);
    const prefs = await settings.setPronouns(userId, context.match[1] ?? "");
    await context.answerCallbackQuery();
    if (before.pronouns === null) {
      await rest.patchSettings(userId, { awaiting_topic_change_opener: true });
      await context.editMessageText(
        `${translator.t(prefs.ui_lang, "onboarding.ready")}\n\n${translator.t(prefs.ui_lang, "topics.choose")}`,
        { reply_markup: practiceTopicKeyboard(translator, prefs.ui_lang) },
      );
      return;
    }
    await context.editMessageText(
      translator.t(prefs.ui_lang, "settings.pronouns_set", {
        pronouns: translator.t(prefs.ui_lang, `pronouns.${prefs.pronouns ?? "they"}`),
      }),
      { reply_markup: settingsKeyboard(translator, prefs.ui_lang) },
    );
  });

  bot.callbackQuery(/^ui_lang:(.+)$/, async (context) => {
    const userId = await authorize(context, rest);
    if (userId === null) return;
    const language = context.match[1] ?? "en";
    if (!translator.hasLocale(language)) throw new Error(`Unsupported language: ${language}`);
    const before = await settings.get(userId);
    const prefs = await settings.setInterfaceLanguage(userId, language);
    await context.answerCallbackQuery();
    if (before.pronouns === null) {
      await context.editMessageText(translator.t(prefs.ui_lang, "onboarding.choose_level"), {
        reply_markup: learnerLevelKeyboard(translator, prefs.ui_lang),
      });
      return;
    }
    await context.editMessageText(
      translator.t(prefs.ui_lang, "settings.ui_language_set", {
        lang: translator.t(prefs.ui_lang, `language.${prefs.ui_lang}`),
      }),
      { reply_markup: settingsKeyboard(translator, prefs.ui_lang) },
    );
  });

  bot.callbackQuery(/^toggle_details:(\d+):(show|hide)$/, async (context) => {
    const userId = await authorize(context, rest);
    if (userId === null) return;
    const messageId = Number(context.match[1]);
    const action = context.match[2];
    const entry = recentCorrections.get(messageId);
    if (!entry) {
      await context.answerCallbackQuery("Sorry, this message is too old to toggle.");
      return;
    }
    const prefs = await settings.get(userId);
    await applyCorrection(
      context,
      translator,
      prefs,
      messageId,
      entry.userText,
      entry.correction,
      entry.source,
      entry.correctionDisplay,
      action === "show"
    );
    await context.answerCallbackQuery();
  });

  bot.callbackQuery(/^how_got_it:([\d:]+)$/, async (context) => {
    if (!context.match) return;
    const matchGroup = (context.match as RegExpMatchArray)[1];
    if (!matchGroup) return;
    const ids = matchGroup.split(":").map(Number).filter(id => id > 0);
    try {
      await context.deleteMessage();
    } catch {}
    
    if (ids.length > 0) {
      try {
        await context.api.deleteMessages(context.chat?.id ?? 0, ids);
      } catch {}
    }
    
    await context.answerCallbackQuery();
  });

  bot.callbackQuery(/^stt_report:(\d+)$/, async (context) => {
    const userId = await authorize(context, rest);
    if (userId === null) return;
    const messageId = Number(context.match[1]);
    try {
      await rest.createSttReport(
        userId,
        context.chat?.id ?? 0,
        messageId,
        context.callbackQuery.message?.text ?? "",
        "",
      );
      const prefs = await settings.get(userId);
      await context.answerCallbackQuery();
      await context.editMessageReplyMarkup({ reply_markup: new InlineKeyboard() });
      await context.reply(translator.t(prefs.ui_lang, "stt.report_confirmed"));
    } catch {
      const prefs = await settings.get(userId);
      await context.answerCallbackQuery({
        text: translator.t(prefs.ui_lang, "stt.report_unavailable"),
        show_alert: true,
      });
    }
  });

  bot.callbackQuery(/^phrase(?:_feedback)?:(\d+):(more_like_this|not_for_me)$/, async (context) => {
    const userId = await authorize(context, rest);
    if (userId === null) return;
    const prefs = await settings.get(userId);
    await rest.sendPhraseFeedback(
      userId,
      Number(context.match[1]),
      context.match[2] as "more_like_this" | "not_for_me",
    );
    await context.answerCallbackQuery();
    const labels =
      context.match[2] === "more_like_this"
        ? {
            more: translator.t(prefs.ui_lang, "phrase.more_like_this_selected"),
            notForMe: translator.t(prefs.ui_lang, "phrase.not_for_me"),
          }
        : {
            more: translator.t(prefs.ui_lang, "phrase.more_like_this"),
            notForMe: translator.t(prefs.ui_lang, "phrase.not_for_me_selected"),
          };
    await context.editMessageReplyMarkup({
      reply_markup: new InlineKeyboard()
        .text(labels.more, `phrase_feedback:${context.match[1]}:more_like_this`)
        .text(labels.notForMe, `phrase_feedback:${context.match[1]}:not_for_me`),
    });
  });

  bot.callbackQuery(/^show_text:(\d+)$/, async (context) => {
    const text = await rest.getVoiceReplyTranscription(
      context.chat?.id ?? 0,
      Number(context.match[1]),
    );
    if (!text) {
      await context.answerCallbackQuery({
        text: translator.t("en", "voice.transcription_unavailable"),
        show_alert: true,
      });
      return;
    }
    await context.answerCallbackQuery();
    await context.reply(text, { reply_to_message_id: Number(context.match[1]) });
    await context.editMessageReplyMarkup({ reply_markup: new InlineKeyboard() });
  });
}
