import { Bot, GrammyError, HttpError, InlineKeyboard, InputFile, type Context } from "grammy";

import { notifyAdmins } from "./admin-notify.js";
import {
  MAX_VOICE_DURATION_SECONDS,
  PENDING_AWAITING_CUSTOM_TOPIC,
  PENDING_AWAITING_HOW_TO_SAY,
} from "./constants.js";
import { formatUserMessage } from "./formatters.js";
import {
  advancedSettingsKeyboard,
  languageKeyboard,
  learnerLevelKeyboard,
  pronounsKeyboard,
  practiceTopicKeyboard,
  replyModeKeyboard,
  settingsKeyboard,
  voiceSpeedKeyboard,
} from "./keyboards.js";
import type { MessageResponse, UserSettings } from "./models.js";
import { RestClientError, type RestClient } from "./rest-client.js";
import type { SettingsService } from "./settings-service.js";
import { createTelegramCdnFileStore, type TelegramFileStore } from "./telegram-file-store.js";
import type { Translator } from "./translator.js";

export type Dependencies = {
  rest: RestClient;
  settings: SettingsService;
  translator: Translator;
  adminIds?: ReadonlySet<number>;
  files?: TelegramFileStore;
};

async function sendPracticeReply(
  context: Context,
  rest: RestClient,
  translator: Translator,
  prefs: UserSettings,
  response: Awaited<ReturnType<RestClient["processMessage"]>>,
): Promise<void> {
  if (response.reply_audio_base64 && prefs.reply_mode === "voice") {
    await context.replyWithChatAction("record_voice");
    const sent = await context.replyWithVoice(
      new InputFile(Buffer.from(response.reply_audio_base64, "base64")),
    );
    await rest.putVoiceReplyTranscription(context.chat?.id ?? 0, sent.message_id, response.reply);
    await context.api.editMessageReplyMarkup(context.chat?.id ?? 0, sent.message_id, {
      reply_markup: new InlineKeyboard().text(
        translator.t(prefs.ui_lang, "voice.show_text"),
        `show_text:${sent.message_id}`,
      ),
    });
    return;
  }
  if (response.reply) {
    const text = response.tts_failed
      ? `${response.reply}\n\n${translator.t(prefs.ui_lang, "voice.tts_fallback")}`
      : response.reply;
    await context.reply(text);
  }
}
export interface BotCacheEntry {
  userText: string;
  correction: Awaited<ReturnType<RestClient["processMessage"]>>["correction"];
  source: "text" | "voice";
  correctionDisplay: MessageResponse["correction_display"];
}
const recentCorrections = new Map<number, BotCacheEntry>();

interface PendingHowPrompts {
  promptId: number;
  commandId: number;
}
const pendingHowPromptIds = new Map<number, PendingHowPrompts>();

async function applyCorrection(
  context: Context,
  translator: Translator,
  prefs: UserSettings,
  messageId: number,
  userText: string,
  correction: Awaited<ReturnType<RestClient["processMessage"]>>["correction"],
  source: "text" | "voice",
  correctionDisplay: MessageResponse["correction_display"],
  showDetails: boolean = true,
): Promise<void> {
  const formatted = formatUserMessage(
    userText,
    correction,
    translator.t(prefs.ui_lang, "correction.mistakes"),
    {
      source,
      transcriptionLabel: translator.t(prefs.ui_lang, "correction.transcription"),
      correctionLabel: translator.t(prefs.ui_lang, "correction.heading"),
      fluencyTipLabel: translator.t(prefs.ui_lang, "correction.fluency_tip"),
      repeatNudgeLabel: translator.t(prefs.ui_lang, "correction.repeat_nudge"),
      wellDoneLabel: translator.t(prefs.ui_lang, "correction.well_done"),
      correctionUnavailableLabel: translator.t(prefs.ui_lang, "correction.unavailable"),
      correctionDisplay,
      showRepeatTip: correction?.show_repeat_tip ?? false,
      showDetails,
    },
  );
  if (!formatted) {
    await context.api.deleteMessage(context.chat?.id ?? 0, messageId);
    return;
  }
  
  let keyboard = new InlineKeyboard();
  const hasMistakes = (correction?.mistakes?.length ?? 0) > 0;
  const hasFluencyTip = (correction?.fluency_tip ?? null) !== null;
  const isCorrectVoice = source === "voice" && !hasMistakes && !hasFluencyTip;
  
  if (hasMistakes || hasFluencyTip || isCorrectVoice) {
    const hideLabel = isCorrectVoice ? "Hide transcription" : "Hide mistakes";
    const showLabel = isCorrectVoice ? "Show transcription" : "Show mistakes";
    keyboard = keyboard.text(
      showDetails ? hideLabel : showLabel,
      `toggle_details:${messageId}:${showDetails ? "hide" : "show"}`
    );
  }
  
  if (source === "voice" && correctionDisplay !== "none") {
    if (hasMistakes || hasFluencyTip) keyboard = keyboard.row();
    keyboard = keyboard.text(
      translator.t(prefs.ui_lang, "stt.report"),
      `stt_report:${messageId}`,
    );
  }

  await context.api.editMessageText(context.chat?.id ?? 0, messageId, formatted.text, {
    parse_mode: "HTML",
    ...(keyboard.inline_keyboard.length > 0 ? { reply_markup: keyboard } : {}),
  });
  
  // Clean up cache to prevent memory leak (keep recent 1000)
  if (recentCorrections.size > 1000) {
    const firstKey = recentCorrections.keys().next().value;
    if (firstKey !== undefined) recentCorrections.delete(firstKey);
  }
  recentCorrections.set(messageId, {
    userText,
    correction,
    source,
    correctionDisplay,
  });
}

async function identify(context: Context, rest: RestClient): Promise<number> {
  if (!context.from) throw new Error("Telegram user is unavailable");
  return rest.telegramServiceUpsert(context.from.id, {
    ...(context.from.username ? { username: context.from.username } : {}),
    ...(context.from.first_name ? { firstName: context.from.first_name } : {}),
  });
}

async function authorize(
  context: Context,
  rest: RestClient,
  billable = false,
): Promise<number | null> {
  const userId = await identify(context, rest);
  const access = await rest.checkAccess(userId, billable);
  if (access.allowed) return userId;
  const key = access.reason === "rate_limited" ? "errors.rate_limited" : "errors.access_denied";
  await context.reply(access.maintenance_message || key);
  return null;
}

function paywallPayload(body: unknown): { message: string; checkoutUrl: string | null } | null {
  if (typeof body !== "object" || body === null) return null;
  const paywall = (body as { paywall?: { message?: string; checkout_url?: string | null } })
    .paywall;
  if (!paywall?.message) return null;
  return { message: paywall.message, checkoutUrl: paywall.checkout_url ?? null };
}

async function replyWithPaywall(
  context: Context,
  body: unknown,
  options: { translator: Translator; uiLang: string; messageId?: number },
): Promise<void> {
  const payload = paywallPayload(body);
  const detail =
    typeof body === "object" &&
    body !== null &&
    typeof (body as { detail?: string }).detail === "string"
      ? (body as { detail: string }).detail
      : "Payment required";
  const message = payload?.message ?? detail;
  const buttonLabel = options.translator.t(options.uiLang, "paywall.subscribe_button");
  const keyboard = payload?.checkoutUrl
    ? new InlineKeyboard().url(buttonLabel, payload.checkoutUrl)
    : undefined;
  if (options.messageId !== undefined) {
    await context.api.editMessageText(context.chat?.id ?? 0, options.messageId, message, {
      ...(keyboard ? { reply_markup: keyboard } : {}),
    });
    return;
  }
  await context.reply(message, ...(keyboard ? [{ reply_markup: keyboard }] : []));
}

async function replyWithPracticeFailure(
  context: Context,
  options: {
    translator: Translator;
    uiLang: string;
    messageId?: number;
    key: "error.llm_failed" | "error.practice_in_progress" | "error.stt_failed" | "error.stt_empty";
  },
): Promise<void> {
  const message = options.translator.t(options.uiLang, options.key);
  if (options.messageId !== undefined) {
    await context.api.editMessageText(context.chat?.id ?? 0, options.messageId, message);
    return;
  }
  await context.reply(message);
}

function formatBotError(error: unknown): string {
  if (error instanceof RestClientError) {
    const detail =
      typeof error.body === "object" &&
      error.body !== null &&
      typeof (error.body as { detail?: unknown }).detail === "string"
        ? (error.body as { detail: string }).detail
        : error.message;
    return `REST error ${error.status}: ${detail}`;
  }
  if (error instanceof GrammyError) return `Telegram API error: ${error.description}`;
  if (error instanceof HttpError) return `Telegram transport error: ${String(error.error)}`;
  return error instanceof Error ? `Bot error: ${error.message}` : `Bot error: ${String(error)}`;
}

async function sendHowToSay(
  context: Context,
  rest: RestClient,
  translator: Translator,
  prefs: UserSettings,
  userId: number,
  query: string,
): Promise<void> {
  try {
    const response = await rest.howToSay(userId, query);
    const userMessageId = context.message?.message_id;
    const gotItLabel = translator.t(prefs.ui_lang, "how.got_it") || "Got it"; // fallback if key is missing
    const keyboard = new InlineKeyboard().text(
      gotItLabel,
      userMessageId ? `how_got_it:${userMessageId}` : "how_got_it:0"
    );
    await context.reply(response.card_html, { parse_mode: "HTML", reply_markup: keyboard });
  } catch (error) {
    if (error instanceof RestClientError && error.status === 403) {
      await replyWithPaywall(context, error.body, {
        translator,
        uiLang: prefs.ui_lang,
      });
      return;
    }
    if (error instanceof RestClientError) {
      await replyWithPracticeFailure(context, {
        translator,
        uiLang: prefs.ui_lang,
        key: "error.llm_failed",
      });
      return;
    }
    throw error;
  }
}

async function startConversationReset(
  context: Context,
  rest: RestClient,
  translator: Translator,
  mode: "reply" | "edit" = "reply",
): Promise<void> {
  const userId = await authorize(context, rest);
  if (userId === null) return;
  const prefs = await rest.getSettings(userId);
  try {
    await rest.assertCanPractice(userId);
  } catch (error) {
    if (error instanceof RestClientError && error.status === 403) {
      await replyWithPaywall(context, error.body, {
        translator,
        uiLang: prefs.ui_lang,
      });
      return;
    }
    throw error;
  }
  const resetPrefs = await rest.resetConversation(userId);
  const text = translator.t(resetPrefs.ui_lang, "reset.done");
  const replyMarkup = practiceTopicKeyboard(translator, resetPrefs.ui_lang);
  if (mode === "edit") {
    await context.editMessageText(text, { reply_markup: replyMarkup });
    return;
  }
  await context.reply(text, { reply_markup: replyMarkup });
}

async function sendTopicOpener(
  context: Context,
  rest: RestClient,
  translator: Translator,
  prefs: UserSettings,
): Promise<void> {
  try {
    const opener = await rest.generateOpener(prefs.user_id);
    await sendPracticeReply(context, rest, translator, prefs, opener);
  } catch (error) {
    if (error instanceof RestClientError && error.status === 403) {
      await replyWithPaywall(context, error.body, {
        translator,
        uiLang: prefs.ui_lang,
      });
      return;
    }
    if (error instanceof RestClientError) {
      await replyWithPracticeFailure(context, {
        translator,
        uiLang: prefs.ui_lang,
        key: "error.llm_failed",
      });
      return;
    }
    throw error;
  }
}

async function current(
  context: Context,
  dependencies: Dependencies,
): Promise<[number, UserSettings] | null> {
  const userId = await authorize(context, dependencies.rest);
  if (userId === null) return null;
  return [userId, await dependencies.settings.get(userId)];
}

async function recordAnalyticsEvent(
  rest: RestClient,
  eventName: string,
  userId: number,
): Promise<void> {
  try {
    await rest.createAnalyticsEvent(eventName, userId);
  } catch (error) {
    if (!(error instanceof RestClientError)) throw error;
  }
}

function customTopicRejectionKey(body: unknown): "topics.custom_empty" | "topics.custom_rejected" {
  if (
    typeof body === "object" &&
    body !== null &&
    ((body as { reason?: string }).reason === "empty" ||
      (body as { detail?: string }).detail === "custom_topic_empty")
  ) {
    return "topics.custom_empty";
  }
  return "topics.custom_rejected";
}

export function createBot(token: string, dependencies: Dependencies): Bot {
  const files = dependencies.files ?? createTelegramCdnFileStore();
  const bot = new Bot(token);
  const activePracticeUsers = new Set<number>();
  const { rest, settings, translator } = dependencies;

  bot.command("start", async (context) => {
    const result = await current(context, dependencies);
    if (!result) return;
    const [, prefs] = result;
    if (prefs.pronouns !== null) {
      await context.reply(translator.t(prefs.ui_lang, "start.back"));
      return;
    }
    await rest.createAnalyticsEvent("bot.start", prefs.user_id);
    await context.reply(
      `${translator.t("en", "onboarding.intro.title")}\n\n${translator.t("en", "onboarding.intro.body")}\n\n${translator.t("en", "onboarding.choose_language")}`,
      { reply_markup: languageKeyboard(translator) },
    );
  });

  bot.command("help", async (context) => {
    const result = await current(context, dependencies);
    if (!result) return;
    const [userId, prefs] = result;
    let text = translator.t(prefs.ui_lang, "help.text");
    try {
      const decision = await rest.evaluateFeature(userId, "help-copy-v2");
      if (decision.enabled) {
        text += `\n\n${translator.t(prefs.ui_lang, "help.v2.guided_tip")}`;
      }
    } catch (error) {
      if (!(error instanceof RestClientError)) throw error;
    }
    await context.reply(text);
  });

  bot.command("settings", async (context) => {
    const result = await current(context, dependencies);
    if (!result) return;
    const [, prefs] = result;
    await context.reply(translator.t(prefs.ui_lang, "settings.menu_title"), {
      reply_markup: settingsKeyboard(translator, prefs.ui_lang),
    });
  });

  bot.command("reset", async (context) => {
    await startConversationReset(context, rest, translator);
  });

  bot.command("new", async (context) => {
    await startConversationReset(context, rest, translator);
  });

  bot.command("how", async (context) => {
    const result = await current(context, dependencies);
    if (!result) return;
    const [userId, prefs] = result;
    const query = typeof context.match === "string" ? context.match.trim() : "";
    if (!query) {
      await settings.beginHowToSay(userId);
      const promptMsg = await context.reply(translator.t(prefs.ui_lang, "how.prompt"));
      pendingHowPromptIds.set(userId, {
        promptId: promptMsg.message_id,
        commandId: context.message?.message_id ?? 0,
      });
      return;
    }
    await sendHowToSay(context, rest, translator, prefs, userId, query);
  });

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

  bot.on("message:text", async (context, next) => {
    const leadingCommand = context.message.entities?.some(
      (entity) => entity.type === "bot_command" && entity.offset === 0,
    );
    if (leadingCommand) return next();
    const generalUserId = await authorize(context, rest);
    if (generalUserId === null) return;
    const initial = await settings.get(generalUserId);
    if (initial.pending_action === PENDING_AWAITING_HOW_TO_SAY) {
      await settings.clearPendingAction(generalUserId);
      const pending = pendingHowPromptIds.get(generalUserId);
      pendingHowPromptIds.delete(generalUserId);
      if (pending) {
        try {
          const toDelete = [pending.promptId, pending.commandId].filter((id) => id > 0);
          if (toDelete.length > 0) {
            await context.api.deleteMessages(context.chat?.id ?? 0, toDelete);
          }
        } catch {}
      }
      await sendHowToSay(context, rest, translator, initial, generalUserId, context.message.text);
      return;
    }
    if (initial.pending_action === PENDING_AWAITING_CUSTOM_TOPIC) {
      try {
        const prefs = await settings.setCustomTopic(generalUserId, context.message.text);
        await context.reply(
          translator.t(prefs.ui_lang, "topics.custom_set", {
            topic: prefs.session_topic_text ?? "",
          }),
        );
        await sendTopicOpener(context, rest, translator, prefs);
      } catch (error) {
        if (error instanceof RestClientError && error.status === 400) {
          await context.reply(translator.t(initial.ui_lang, customTopicRejectionKey(error.body)), {
            reply_markup: practiceTopicKeyboard(translator, initial.ui_lang),
          });
          return;
        }
        if (error instanceof RestClientError && error.status === 403) {
          await replyWithPaywall(context, error.body, {
            translator,
            uiLang: initial.ui_lang,
          });
          return;
        }
        if (error instanceof RestClientError) {
          await replyWithPracticeFailure(context, {
            translator,
            uiLang: initial.ui_lang,
            key: "error.llm_failed",
          });
          return;
        }
        throw error;
      }
      return;
    }
    const userId = await authorize(context, rest, true);
    if (userId === null) return;
    const prefs = await settings.get(userId);
    if (activePracticeUsers.has(userId)) {
      await context.reply(translator.t(prefs.ui_lang, "error.practice_in_progress"));
      return;
    }
    activePracticeUsers.add(userId);
    const transcriptMessage = await context.reply("…");
    try {
      await context.replyWithChatAction(prefs.reply_mode === "voice" ? "record_voice" : "typing");
      const response = await rest.processMessage(userId, context.message.text);
      await applyCorrection(
        context,
        translator,
        prefs,
        transcriptMessage.message_id,
        context.message.text,
        response.correction,
        "text",
        response.correction_display,
      );
      await new Promise(resolve => setTimeout(resolve, 2000));
      await sendPracticeReply(context, rest, translator, prefs, response);
    } catch (error) {
      if (error instanceof RestClientError && error.status === 403) {
        await replyWithPaywall(context, error.body, {
          translator,
          uiLang: prefs.ui_lang,
          messageId: transcriptMessage.message_id,
        });
        return;
      }
      if (error instanceof RestClientError && error.status === 409) {
        await replyWithPracticeFailure(context, {
          translator,
          uiLang: prefs.ui_lang,
          messageId: transcriptMessage.message_id,
          key: "error.practice_in_progress",
        });
        return;
      }
      if (error instanceof RestClientError) {
        await replyWithPracticeFailure(context, {
          translator,
          uiLang: prefs.ui_lang,
          messageId: transcriptMessage.message_id,
          key: "error.llm_failed",
        });
        return;
      }
      throw error;
    } finally {
      activePracticeUsers.delete(userId);
    }
  });

  bot.on("message:voice", async (context) => {
    const userId = await authorize(context, rest, true);
    if (userId === null) return;
    const prefs = await settings.get(userId);
    if (context.message.voice.duration > MAX_VOICE_DURATION_SECONDS) {
      await context.reply(translator.t(prefs.ui_lang, "error.voice_too_long"));
      return;
    }
    if (activePracticeUsers.has(userId) || (await rest.isPracticeActive(userId))) {
      await context.reply(translator.t(prefs.ui_lang, "error.practice_in_progress"));
      return;
    }
    activePracticeUsers.add(userId);
    await context.replyWithChatAction(prefs.reply_mode === "voice" ? "record_voice" : "typing");
    const transcriptMessage = await context.reply("…");
    try {
      const file = await context.api.getFile(context.message.voice.file_id);
      if (!file.file_path) throw new Error("Telegram voice file path is unavailable");
      const audio = await files.download(token, file.file_path);
      let transcript;
      try {
        transcript = await rest.transcribeVoice(userId, audio, {
          chatId: context.chat.id,
          messageId: context.message.message_id,
          voiceFileId: context.message.voice.file_id,
        });
      } catch (error) {
        if (error instanceof RestClientError) {
          await replyWithPracticeFailure(context, {
            translator,
            uiLang: prefs.ui_lang,
            messageId: transcriptMessage.message_id,
            key: "error.stt_failed",
          });
          return;
        }
        throw error;
      }
      if (!transcript.text.trim()) {
        await replyWithPracticeFailure(context, {
          translator,
          uiLang: prefs.ui_lang,
          messageId: transcriptMessage.message_id,
          key: "error.stt_empty",
        });
        return;
      }
      await context.replyWithChatAction(prefs.reply_mode === "voice" ? "record_voice" : "typing");
      const response = await rest.processMessage(userId, transcript.text, {
        inputSource: "voice",
        sttMs: transcript.latencyMs,
      });
      await applyCorrection(
        context,
        translator,
        prefs,
        transcriptMessage.message_id,
        transcript.text,
        response.correction,
        "voice",
        response.correction_display,
      );
      await new Promise(resolve => setTimeout(resolve, 2000));
      await sendPracticeReply(context, rest, translator, prefs, response);
    } catch (error) {
      if (error instanceof RestClientError && error.status === 403) {
        await replyWithPaywall(context, error.body, {
          translator,
          uiLang: prefs.ui_lang,
          messageId: transcriptMessage.message_id,
        });
        return;
      }
      if (error instanceof RestClientError && error.status === 409) {
        await replyWithPracticeFailure(context, {
          translator,
          uiLang: prefs.ui_lang,
          messageId: transcriptMessage.message_id,
          key: "error.practice_in_progress",
        });
        return;
      }
      if (error instanceof RestClientError) {
        await replyWithPracticeFailure(context, {
          translator,
          uiLang: prefs.ui_lang,
          messageId: transcriptMessage.message_id,
          key: "error.llm_failed",
        });
        return;
      }
      throw error;
    } finally {
      activePracticeUsers.delete(userId);
    }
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
  bot.callbackQuery(/^how_got_it:(\d+)$/, async (context) => {
    const userMessageId = Number(context.match[1]);
    try {
      await context.deleteMessage();
    } catch {}
    if (userMessageId > 0) {
      try {
        await context.api.deleteMessage(context.chat?.id ?? 0, userMessageId);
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

  bot.on("message:entities:bot_command", async (context) => {
    const result = await current(context, dependencies);
    if (!result) return;
    await context.reply(translator.t(result[1].ui_lang, "error.unknown_command"));
  });

  bot.catch(({ error }) => {
    const message = formatBotError(error);
    process.stderr.write(`${message}\n`);
    void notifyAdmins(bot, dependencies.adminIds ?? new Set(), message);
  });
  return bot;
}
