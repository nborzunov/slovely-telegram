import { InlineKeyboard, type Bot } from "grammy";

import { escapeHtml } from "../presentation/formatters.js";
import type { RestClient } from "../infrastructure/rest-client.js";
import type { Translator } from "./translator.js";

export type OutreachBubble = {
  kind: "phrase" | "prompt" | "premium_card" | string;
  text: string;
  notify: boolean;
  modality?: "text";
  phrase_id?: number;
  checkout_url?: string | null;
};

export type OutreachDelivery =
  | {
      type: "lifecycle_package";
      id: number;
      telegram_id: number;
      ui_lang?: string;
      bubbles: OutreachBubble[];
    }
  | {
      type: "daily_phrase";
      id: number;
      telegram_id: number;
      ui_lang?: string;
      phrase_text?: string;
      translation?: string;
      examples?: unknown;
      card_html?: string;
      include_tip?: boolean;
    };

export function formatDailyPhrase(delivery: {
  phrase_text?: unknown;
  translation?: unknown;
  examples?: unknown;
  ui_lang?: unknown;
  card_html?: unknown;
  include_tip?: unknown;
}): string {
  if (typeof delivery.card_html === "string" && delivery.card_html.trim()) {
    return delivery.card_html;
  }
  const phraseText = typeof delivery.phrase_text === "string" ? delivery.phrase_text : "";
  const translation = typeof delivery.translation === "string" ? delivery.translation : "";
  const uiLang = typeof delivery.ui_lang === "string" ? delivery.ui_lang : "en";
  const includeTip = delivery.include_tip !== false;
  const examples = Array.isArray(delivery.examples)
    ? delivery.examples.filter((value): value is string => typeof value === "string")
    : [];
  const headings: Record<string, string> = {
    en: "Daily Phrase",
    sl: "Dnevna fraza",
    ru: "Фраза дня",
  };
  const tips: Record<string, string> = {
    en: "Tip: Try using this phrase in your chat today.",
    sl: "Nasvet: Poskusi danes uporabiti to frazo v pogovoru.",
    ru: "Подсказка: Попробуй использовать эту фразу в чате сегодня.",
  };
  const exampleLabels: Record<string, string> = {
    en: "Example:",
    sl: "Primer:",
    ru: "Пример:",
  };
  const lines = [
    `📅 <b>${headings[uiLang] ?? headings.en}</b>`,
    "",
    `<i>${escapeHtml(phraseText)}</i>`,
  ];
  if (translation) lines.push("", `🇬🇧 ${escapeHtml(translation)}`);
  const example = examples[0];
  if (example) {
    lines.push("", `<b>${exampleLabels[uiLang] ?? exampleLabels.en}</b>`);
    const match = /^(.*)\(([^()]*)\)$/.exec(example);
    if (match) {
      lines.push(
        `🔹 <b>${escapeHtml(match[1]?.trim() ?? "")}</b>`,
        `<blockquote><i>${escapeHtml(match[2]?.trim() ?? "")}</i></blockquote>`,
      );
    } else {
      lines.push(`🔹 <i>${escapeHtml(example)}</i>`);
    }
  }
  if (includeTip) lines.push("", `💡 <i>${tips[uiLang] ?? tips.en}</i>`);
  return lines.join("\n");
}

function phraseFeedbackKeyboard(
  translator: Translator,
  uiLang: string,
  phraseId: number,
): InlineKeyboard {
  return new InlineKeyboard()
    .text(
      translator.t(uiLang, "phrase.more_like_this"),
      `phrase_feedback:${phraseId}:more_like_this`,
    )
    .text(translator.t(uiLang, "phrase.not_for_me"), `phrase_feedback:${phraseId}:not_for_me`);
}

function premiumSubscribeKeyboard(
  translator: Translator,
  uiLang: string,
  checkoutUrl: string,
): InlineKeyboard {
  return new InlineKeyboard().url(translator.t(uiLang, "paywall.subscribe_button"), checkoutUrl);
}

function keyboardForBubble(
  bubble: OutreachBubble,
  translator: Translator,
  uiLang: string,
): InlineKeyboard | undefined {
  if (bubble.kind === "phrase" && typeof bubble.phrase_id === "number") {
    return phraseFeedbackKeyboard(translator, uiLang, bubble.phrase_id);
  }
  if (
    bubble.kind === "premium_card" &&
    typeof bubble.checkout_url === "string" &&
    bubble.checkout_url
  ) {
    return premiumSubscribeKeyboard(translator, uiLang, bubble.checkout_url);
  }
  return undefined;
}

async function deliverLifecyclePackage(
  bot: Bot,
  rest: RestClient,
  translator: Translator,
  delivery: Extract<OutreachDelivery, { type: "lifecycle_package" }>,
): Promise<void> {
  const chatId = Number(delivery.telegram_id);
  const uiLang = delivery.ui_lang ?? "en";
  for (const bubble of delivery.bubbles) {
    if (!bubble.text) continue;
    const keyboard = keyboardForBubble(bubble, translator, uiLang);
    await bot.api.sendMessage(chatId, bubble.text, {
      parse_mode: "HTML",
      disable_notification: !bubble.notify,
      ...(keyboard ? { reply_markup: keyboard } : {}),
    });
  }
  await rest.markOutreachDelivered(delivery.id, "lifecycle_package");
}

async function deliverDailyPhraseCard(
  bot: Bot,
  rest: RestClient,
  translator: Translator,
  delivery: Extract<OutreachDelivery, { type: "daily_phrase" }>,
): Promise<void> {
  const chatId = Number(delivery.telegram_id);
  const uiLang = delivery.ui_lang ?? "en";
  const text = formatDailyPhrase(delivery);
  await bot.api.sendMessage(chatId, text, {
    parse_mode: "HTML",
    reply_markup: phraseFeedbackKeyboard(translator, uiLang, delivery.id),
    disable_notification: false,
  });
  await rest.markOutreachDelivered(delivery.id, "daily_phrase");
}

export async function deliverPendingOutreach(
  bot: Bot,
  rest: RestClient,
  translator: Translator,
): Promise<void> {
  const pending = await rest.getPendingOutreach();
  for (const delivery of pending) {
    const chatId = Number(delivery.telegram_id);
    if (!Number.isFinite(chatId)) continue;
    try {
      if (delivery.type === "lifecycle_package") {
        await deliverLifecyclePackage(bot, rest, translator, delivery);
      } else {
        await deliverDailyPhraseCard(bot, rest, translator, delivery);
      }
    } catch (error) {
      process.stderr.write(`Outreach delivery failed for ${chatId}: ${String(error)}\n`);
    }
  }
}

/** @deprecated Prefer deliverPendingOutreach */
export const broadcastDailyPhrases = deliverPendingOutreach;
/** @deprecated Prefer deliverPendingOutreach */
export const broadcastPhraseOfTheDay = deliverPendingOutreach;
/** @deprecated Prefer formatDailyPhrase */
export const formatPhraseOfTheDay = formatDailyPhrase;

export async function runOutreachDeliveryJob(
  bot: Bot,
  rest: RestClient,
  translator: Translator,
): Promise<void> {
  try {
    await deliverPendingOutreach(bot, rest, translator);
  } catch (error) {
    process.stderr.write(`Outreach delivery job failed: ${String(error)}\n`);
  }
}

/** @deprecated Prefer runOutreachDeliveryJob */
export const runPhraseBroadcastJob = runOutreachDeliveryJob;

export function scheduleJobs(bot: Bot, rest: RestClient, translator: Translator): () => void {
  const timer = setInterval(() => void runOutreachDeliveryJob(bot, rest, translator), 60_000);
  timer.unref();
  return () => clearInterval(timer);
}
