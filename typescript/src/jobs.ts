import { InlineKeyboard, type Bot } from "grammy";

import type { RestClient } from "./rest-client.js";

const BUTTONS: Record<string, { more: string; notForMe: string }> = {
  en: { more: "More like this", notForMe: "Not for me" },
  sl: { more: "Več takih", notForMe: "Ni zame" },
  ru: { more: "Ещё такие", notForMe: "Не для меня" },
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
    `🌟 <b>${headings[uiLang] ?? headings.en}</b> 🌟`,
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

function escapeHtml(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

function bubbleText(bubble: unknown): string {
  if (typeof bubble !== "object" || bubble === null) return "";
  const text = (bubble as { text?: unknown }).text;
  return typeof text === "string" ? text : "";
}

function bubbleNotify(bubble: unknown): boolean {
  if (typeof bubble !== "object" || bubble === null) return false;
  return (bubble as { notify?: unknown }).notify === true;
}

export async function broadcastDailyPhrases(bot: Bot, rest: RestClient): Promise<void> {
  const pending = await rest.getPendingDailyPhrases();
  for (const delivery of pending) {
    const id = Number(delivery.id);
    const chatId = Number(delivery.telegram_id);
    if (!Number.isFinite(chatId)) continue;
    try {
      if (Array.isArray(delivery.bubbles) && delivery.bubbles.length > 0) {
        for (const bubble of delivery.bubbles) {
          const text = bubbleText(bubble);
          if (!text) continue;
          const kind =
            typeof bubble === "object" && bubble !== null && "kind" in bubble
              ? (bubble as { kind?: unknown }).kind
              : undefined;
          const phraseId =
            typeof bubble === "object" && bubble !== null && "phrase_id" in bubble
              ? Number((bubble as { phrase_id?: unknown }).phrase_id)
              : NaN;
          const uiLang = typeof delivery.ui_lang === "string" ? delivery.ui_lang : "en";
          const labels = BUTTONS[uiLang] ?? BUTTONS.en!;
          const keyboard =
            kind === "phrase" && Number.isFinite(phraseId)
              ? new InlineKeyboard()
                  .text(labels.more, `phrase_feedback:${phraseId}:more_like_this`)
                  .text(labels.notForMe, `phrase_feedback:${phraseId}:not_for_me`)
              : undefined;
          await bot.api.sendMessage(chatId, text, {
            parse_mode: "HTML",
            disable_notification: !bubbleNotify(bubble),
            ...(keyboard ? { reply_markup: keyboard } : {}),
          });
        }
        await rest.markDailyPhraseDelivered(id);
        continue;
      }
      const uiLang = typeof delivery.ui_lang === "string" ? delivery.ui_lang : "en";
      const labels = BUTTONS[uiLang] ?? BUTTONS.en!;
      const text = formatDailyPhrase(delivery);
      const keyboard = new InlineKeyboard()
        .text(labels.more, `phrase_feedback:${id}:more_like_this`)
        .text(labels.notForMe, `phrase_feedback:${id}:not_for_me`);
      await bot.api.sendMessage(chatId, text, {
        parse_mode: "HTML",
        reply_markup: keyboard,
        disable_notification: false,
      });
      await rest.markDailyPhraseDelivered(id);
    } catch (error) {
      process.stderr.write(`Daily Phrase delivery failed for ${chatId}: ${String(error)}\n`);
    }
  }
}

/** @deprecated Use broadcastDailyPhrases */
export const broadcastPhraseOfTheDay = broadcastDailyPhrases;
/** @deprecated Use formatDailyPhrase */
export const formatPhraseOfTheDay = formatDailyPhrase;

export async function runPhraseBroadcastJob(bot: Bot, rest: RestClient): Promise<void> {
  try {
    await broadcastDailyPhrases(bot, rest);
  } catch (error) {
    process.stderr.write(`Daily Phrase delivery job failed: ${String(error)}\n`);
  }
}

export function scheduleJobs(bot: Bot, rest: RestClient): () => void {
  const timer = setInterval(() => void runPhraseBroadcastJob(bot, rest), 60_000);
  timer.unref();
  return () => clearInterval(timer);
}
