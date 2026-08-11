import { GrammyError, HttpError, InlineKeyboard, InputFile, type Context } from "grammy";

import { practiceTopicKeyboard } from "../keyboards.js";
import { formatUserMessage } from "../formatters.js";
import type { MessageResponse, UserSettings } from "../../core/models.js";
import { RestClientError, type RestClient } from "../../infrastructure/rest-client.js";
import type { SettingsService } from "../../application/settings-service.js";
import { type TelegramFileStore } from "../../infrastructure/telegram-file-store.js";
import type { Translator } from "../../application/translator.js";

export type Dependencies = {
  rest: RestClient;
  settings: SettingsService;
  translator: Translator;
  adminIds?: ReadonlySet<number>;
  files?: TelegramFileStore;
};

export async function sendPracticeReply(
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
export const recentCorrections = new Map<number, BotCacheEntry>();

export interface PendingHowPrompts {
  promptId: number;
  commandId: number;
}
export const pendingHowPromptIds = new Map<number, PendingHowPrompts>();
export const activePracticeUsers = new Set<number>();

export async function applyCorrection(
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

export async function identify(context: Context, rest: RestClient): Promise<number> {
  if (!context.from) throw new Error("Telegram user is unavailable");
  return rest.telegramServiceUpsert(context.from.id, {
    ...(context.from.username ? { username: context.from.username } : {}),
    ...(context.from.first_name ? { firstName: context.from.first_name } : {}),
  });
}

export async function authorize(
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

export function paywallPayload(body: unknown): { message: string; checkoutUrl: string | null } | null {
  if (typeof body !== "object" || body === null) return null;
  const paywall = (body as { paywall?: { message?: string; checkout_url?: string | null } })
    .paywall;
  if (!paywall?.message) return null;
  return { message: paywall.message, checkoutUrl: paywall.checkout_url ?? null };
}

export async function replyWithPaywall(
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

export async function replyWithPracticeFailure(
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

export function formatBotError(error: unknown): string {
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

export async function sendHowToSay(
  context: Context,
  rest: RestClient,
  translator: Translator,
  prefs: UserSettings,
  userId: number,
  query: string,
  extraDeletes: number[] = [],
): Promise<void> {
  await context.replyWithChatAction("typing").catch(() => {});
  try {
    const response = await rest.howToSay(userId, query);
    const userMessageId = context.message?.message_id;
    const gotItLabel = translator.t(prefs.ui_lang, "how.got_it") || "Got it";
    
    const idsToKeep = [userMessageId, ...extraDeletes].filter((id): id is number => !!id && id > 0);
    const callbackData = idsToKeep.length > 0 ? `how_got_it:${idsToKeep.join(":")}` : "how_got_it:0";

    const keyboard = new InlineKeyboard().text(
      gotItLabel,
      callbackData
    );
    await context.reply(response.card_html, { parse_mode: "HTML", reply_markup: keyboard });
  } catch (error) {
    if (extraDeletes.length > 0) {
      await context.api.deleteMessages(context.chat?.id ?? 0, extraDeletes).catch(() => {});
    }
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

export async function startConversationReset(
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

export async function sendTopicOpener(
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

export async function current(
  context: Context,
  dependencies: Dependencies,
): Promise<[number, UserSettings] | null> {
  const userId = await authorize(context, dependencies.rest);
  if (userId === null) return null;
  return [userId, await dependencies.settings.get(userId)];
}

export async function recordAnalyticsEvent(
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

export function customTopicRejectionKey(body: unknown): "topics.custom_empty" | "topics.custom_rejected" {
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
