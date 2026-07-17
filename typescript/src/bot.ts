import { Bot, GrammyError, HttpError, InlineKeyboard, InputFile, type Context } from "grammy";

import { notifyAdmins } from "./admin-notify.js";
import { MAX_VOICE_DURATION_SECONDS } from "./constants.js";
import { formatUserMessage } from "./formatters.js";
import {
  correctionsKeyboard,
  languageKeyboard,
  levelKeyboard,
  pronounsKeyboard,
  replyModeKeyboard,
  topicKeyboard,
  voiceSpeedKeyboard,
} from "./keyboards.js";
import type { UserSettings } from "./models.js";
import { RestClientError, type RestClient } from "./rest-client.js";
import type { SettingsService } from "./settings-service.js";
import type { Translator } from "./translator.js";

type Dependencies = {
  rest: RestClient;
  settings: SettingsService;
  translator: Translator;
  adminIds?: ReadonlySet<number>;
};

async function sendPracticeReply(
  context: Context,
  rest: RestClient,
  translator: Translator,
  prefs: UserSettings,
  response: Awaited<ReturnType<RestClient["processMessage"]>>,
): Promise<void> {
  if (response.reply_audio_base64 && prefs.reply_mode === "voice") {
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

async function applyCorrection(
  context: Context,
  translator: Translator,
  prefs: UserSettings,
  messageId: number,
  userText: string,
  correction: Awaited<ReturnType<RestClient["processMessage"]>>["correction"],
  source: "text" | "voice",
  correctionAvailable: boolean,
): Promise<void> {
  const formatted = formatUserMessage(
    userText,
    correction,
    translator.t(prefs.ui_lang, "correction.mistakes"),
    {
      source,
      transcriptionLabel: translator.t(prefs.ui_lang, "correction.transcription"),
      correctionLabel: translator.t(prefs.ui_lang, "correction.heading"),
      wellDoneLabel: translator.t(prefs.ui_lang, "correction.well_done"),
      correctionUnavailableLabel: translator.t(prefs.ui_lang, "correction.unavailable"),
      correctionAvailable,
    },
  );
  await context.api.editMessageText(context.chat?.id ?? 0, messageId, formatted.text, {
    parse_mode: "HTML",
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
  translator: Translator,
  prefs: UserSettings,
  body: unknown,
  messageId?: number,
): Promise<void> {
  const payload = paywallPayload(body);
  const message = payload?.message ?? translator.t(prefs.ui_lang, "paywall.message");
  const keyboard = payload?.checkoutUrl
    ? new InlineKeyboard().url(
        translator.t(prefs.ui_lang, "paywall.subscribe_button"),
        payload.checkoutUrl,
      )
    : undefined;
  if (messageId !== undefined) {
    await context.api.editMessageText(context.chat?.id ?? 0, messageId, message, {
      ...(keyboard ? { reply_markup: keyboard } : {}),
    });
    return;
  }
  await context.reply(message, ...(keyboard ? [{ reply_markup: keyboard }] : []));
}

async function current(
  context: Context,
  dependencies: Dependencies,
): Promise<[number, UserSettings] | null> {
  const userId = await authorize(context, dependencies.rest);
  if (userId === null) return null;
  return [userId, await dependencies.settings.get(userId)];
}

export function createBot(token: string, dependencies: Dependencies): Bot {
  const bot = new Bot(token);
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
      if (decision.enabled && decision.variant_key === "guided") {
        text += `\n\n${translator.t(prefs.ui_lang, "help.v2.guided_tip")}`;
        await rest.recordFeatureExposure(userId, "help-copy-v2", "bot.help", { variant: "guided" });
      }
    } catch (error) {
      if (!(error instanceof RestClientError)) throw error;
    }
    await context.reply(text);
  });

  const menus = {
    level: { title: "levels.choose", keyboard: levelKeyboard },
    topics: { title: "topics.choose", keyboard: topicKeyboard },
    corrections: { title: "corrections.choose", keyboard: correctionsKeyboard },
    pronouns: { title: "pronouns.choose", keyboard: pronounsKeyboard },
    reply_mode: { title: "reply_mode.choose", keyboard: replyModeKeyboard },
    voice_speed: { title: "voice_speed.choose", keyboard: voiceSpeedKeyboard },
    language: { title: "language.title", keyboard: languageKeyboard },
  } as const;
  for (const [command, menu] of Object.entries(menus)) {
    bot.command(command, async (context) => {
      const result = await current(context, dependencies);
      if (!result) return;
      const [, prefs] = result;
      await context.reply(translator.t(prefs.ui_lang, menu.title), {
        reply_markup: menu.keyboard(translator, prefs.ui_lang),
      });
    });
  }

  bot.command("reset", async (context) => {
    const userId = await authorize(context, rest);
    if (userId === null) return;
    const prefs = await rest.resetConversation(userId);
    await context.reply(translator.t(prefs.ui_lang, "reset.done"));
    const opener = await rest.generateOpener(userId);
    await sendPracticeReply(context, rest, translator, prefs, opener);
  });

  bot.callbackQuery("topic_custom", async (context) => {
    const userId = await authorize(context, rest);
    if (userId === null) return;
    const prefs = await settings.beginCustomTopic(userId);
    await context.answerCallbackQuery();
    await context.editMessageText(translator.t(prefs.ui_lang, "topics.custom_prompt"));
  });

  bot.callbackQuery("explanations:toggle", async (context) => {
    const userId = await authorize(context, rest);
    if (userId === null) return;
    const currentPrefs = await settings.get(userId);
    const prefs = await settings.setExplanationsInYourLanguage(
      userId,
      !currentPrefs.explanations_in_your_language,
    );
    await context.answerCallbackQuery();
    await context.editMessageText(translator.t(prefs.ui_lang, "language.title"));
  });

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
    );
  });
  bot.callbackQuery(/^topic:(.+)$/, async (context) => {
    const userId = await authorize(context, rest);
    if (userId === null) return;
    const prefs = await settings.setTopic(userId, context.match[1] ?? "");
    await context.answerCallbackQuery();
    await context.editMessageText(
      translator.t(prefs.ui_lang, "settings.topic_set", {
        topic: translator.t(prefs.ui_lang, `topics.${prefs.topic}`),
      }),
    );
  });
  bot.callbackQuery(/^corrections:(.+)$/, async (context) => {
    const userId = await authorize(context, rest);
    if (userId === null) return;
    const prefs = await settings.setCorrections(userId, context.match[1] ?? "");
    await context.answerCallbackQuery();
    await context.editMessageText(
      translator.t(prefs.ui_lang, "settings.corrections_set", {
        mode: translator.t(prefs.ui_lang, `corrections.${prefs.corrections ?? "critical"}`),
      }),
    );
  });
  bot.callbackQuery(/^reply_mode:(.+)$/, async (context) => {
    const userId = await authorize(context, rest);
    if (userId === null) return;
    const prefs = await settings.setReplyMode(userId, context.match[1] ?? "");
    await context.answerCallbackQuery();
    await context.editMessageText(
      translator.t(prefs.ui_lang, "settings.reply_mode_set", {
        mode: translator.t(prefs.ui_lang, `reply_mode.${prefs.reply_mode}`),
      }),
    );
  });
  bot.callbackQuery(/^voice_speed:(.+)$/, async (context) => {
    const userId = await authorize(context, rest);
    if (userId === null) return;
    const prefs = await settings.setVoiceSpeed(userId, context.match[1] ?? "");
    await context.answerCallbackQuery();
    await context.editMessageText(
      translator.t(prefs.ui_lang, "settings.voice_speed_set", {
        speed: translator.t(prefs.ui_lang, `voice_speed.${prefs.voice_speed}`),
      }),
    );
  });
  bot.callbackQuery(/^pronouns:(.+)$/, async (context) => {
    const userId = await authorize(context, rest);
    if (userId === null) return;
    const before = await settings.get(userId);
    const prefs = await settings.setPronouns(userId, context.match[1] ?? "");
    await context.answerCallbackQuery();
    await context.editMessageText(
      before.pronouns === null
        ? translator.t(prefs.ui_lang, "onboarding.ready")
        : translator.t(prefs.ui_lang, "settings.pronouns_set", {
            pronouns: translator.t(prefs.ui_lang, `pronouns.${prefs.pronouns ?? "they"}`),
          }),
    );
  });
  bot.callbackQuery(/^ui_lang:(.+)$/, async (context) => {
    const userId = await authorize(context, rest);
    if (userId === null) return;
    const language = context.match[1] ?? "en";
    if (!translator.hasLocale(language)) throw new Error(`Unsupported language: ${language}`);
    const prefs = await rest.patchSettings(userId, { ui_lang: language });
    await context.answerCallbackQuery();
    await context.editMessageText(translator.t(prefs.ui_lang, "onboarding.choose_level"), {
      reply_markup: levelKeyboard(translator, prefs.ui_lang),
    });
  });

  bot.on("message:text", async (context) => {
    const generalUserId = await authorize(context, rest);
    if (generalUserId === null) return;
    const initial = await settings.get(generalUserId);
    if (initial.pending_action === "awaiting_custom_topic") {
      try {
        const prefs = await settings.setCustomTopic(generalUserId, context.message.text);
        await context.reply(
          translator.t(prefs.ui_lang, "topics.custom_set", {
            topic: prefs.session_topic_text ?? "",
          }),
        );
      } catch {
        await context.reply(translator.t(initial.ui_lang, "error.empty_custom_topic"));
      }
      return;
    }
    const userId = await authorize(context, rest, true);
    if (userId === null) return;
    const prefs = await settings.get(userId);
    const transcriptMessage = await context.reply("…");
    try {
      const response = await rest.processMessage(
        userId,
        context.message.text,
        settings.effectiveCorrectionMode(prefs),
      );
      await applyCorrection(
        context,
        translator,
        prefs,
        transcriptMessage.message_id,
        context.message.text,
        response.correction,
        "text",
        !response.integration_errors.some((error) => error.step === "correction"),
      );
      await sendPracticeReply(context, rest, translator, prefs, response);
    } catch (error) {
      if (error instanceof RestClientError && error.status === 403) {
        await replyWithPaywall(
          context,
          translator,
          prefs,
          error.body,
          transcriptMessage.message_id,
        );
        return;
      }
      throw error;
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
    await context.replyWithChatAction("typing");
    const transcriptMessage = await context.reply("…");
    const file = await context.api.getFile(context.message.voice.file_id);
    if (!file.file_path) throw new Error("Telegram voice file path is unavailable");
    const download = await fetch(`https://api.telegram.org/file/bot${token}/${file.file_path}`);
    if (!download.ok) throw new Error(`Telegram voice download failed with ${download.status}`);
    const transcript = await rest.transcribeVoice(
      userId,
      new Uint8Array(await download.arrayBuffer()),
      {
        chatId: context.chat.id,
        messageId: context.message.message_id,
        voiceFileId: context.message.voice.file_id,
      },
    );
    try {
      const response = await rest.processMessage(
        userId,
        transcript.text,
        settings.effectiveCorrectionMode(prefs),
        { inputSource: "voice", sttMs: transcript.latencyMs },
      );
      await applyCorrection(
        context,
        translator,
        prefs,
        transcriptMessage.message_id,
        transcript.text,
        response.correction,
        "voice",
        !response.integration_errors.some((error) => error.step === "correction"),
      );
      await context.api.editMessageReplyMarkup(context.chat.id, transcriptMessage.message_id, {
        reply_markup: new InlineKeyboard().text(
          translator.t(prefs.ui_lang, "stt.report"),
          `stt_report:${transcriptMessage.message_id}`,
        ),
      });
      await sendPracticeReply(context, rest, translator, prefs, response);
    } catch (error) {
      if (error instanceof RestClientError && error.status === 403) {
        await replyWithPaywall(
          context,
          translator,
          prefs,
          error.body,
          transcriptMessage.message_id,
        );
        return;
      }
      throw error;
    }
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

  bot.callbackQuery(/^phrase(?:_feedback)?:(\d+):(useful|not_useful)$/, async (context) => {
    await rest.sendPhraseFeedback(
      Number(context.match[1]),
      context.match[2] as "useful" | "not_useful",
    );
    await context.answerCallbackQuery({ text: translator.t("en", "phrase.feedback_thanks") });
    const original = context.callbackQuery.message?.text ?? "";
    const choice = context.match[2] === "useful" ? "Useful" : "Not useful";
    if (original)
      await context.editMessageText(`${original}\n\nThanks for the feedback! (${choice})`);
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
    const message =
      error instanceof RestClientError
        ? `REST error ${error.status}: ${JSON.stringify(error.body)}`
        : error instanceof GrammyError
          ? `Telegram API error: ${error.description}`
          : error instanceof HttpError
            ? `Telegram transport error: ${String(error.error)}`
            : `Bot error: ${String(error)}`;
    process.stderr.write(`${message}\n`);
    void notifyAdmins(bot, dependencies.adminIds ?? new Set(), message);
  });
  return bot;
}
