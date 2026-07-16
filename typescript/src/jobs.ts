import { InlineKeyboard, type Bot } from "grammy";

import type { RestClient } from "./rest-client.js";
import { escapeHtml } from "./formatters.js";

export function formatPhraseOfTheDay(phrase: Record<string, unknown>): string {
  const phraseText = typeof phrase.phrase_text === "string" ? phrase.phrase_text : "";
  const translation = typeof phrase.translation === "string" ? phrase.translation : "";
  const examples = Array.isArray(phrase.examples)
    ? phrase.examples.filter((value): value is string => typeof value === "string")
    : [];
  const lines = ["🌟 <b>Phrase of the Day</b> 🌟", "", `<i>${escapeHtml(phraseText)}</i>`];
  if (translation) lines.push("", `🇬🇧 ${escapeHtml(translation)}`);
  if (examples.length) {
    lines.push("", "<b>Examples:</b>");
    for (const example of examples) {
      const match = /^(.*)\(([^()]*)\)$/.exec(example);
      if (match)
        lines.push(
          `🔹 <b>${escapeHtml(match[1]?.trim() ?? "")}</b>`,
          `<blockquote><i>${escapeHtml(match[2]?.trim() ?? "")}</i></blockquote>`,
        );
      else lines.push(`🔹 <i>${escapeHtml(example)}</i>`);
    }
  }
  lines.push(
    "",
    "💡 <i>Tip: Try using this phrase in your chat today to add it to your active vocabulary!</i>",
  );
  return lines.join("\n");
}

export async function broadcastPhraseOfTheDay(bot: Bot, rest: RestClient): Promise<void> {
  const phrase = await rest.getPendingPhraseBroadcast();
  if (!phrase) return;
  const id = Number(phrase.id);
  const text = formatPhraseOfTheDay(phrase);
  const keyboard = new InlineKeyboard()
    .text("👍 Useful", `phrase_feedback:${id}:useful`)
    .text("👎 Not useful", `phrase_feedback:${id}:not_useful`);
  const recipients = await rest.getAllTelegramIds();
  for (const chatId of recipients) {
    try {
      await bot.api.sendMessage(chatId, text, { parse_mode: "HTML", reply_markup: keyboard });
    } catch (error) {
      process.stderr.write(`Phrase broadcast failed for ${chatId}: ${String(error)}\n`);
    }
  }
  await rest.markPhraseBroadcasted(id);
}

export async function runPhraseBroadcastJob(bot: Bot, rest: RestClient): Promise<void> {
  try {
    await broadcastPhraseOfTheDay(bot, rest);
  } catch (error) {
    process.stderr.write(`Phrase broadcast job failed: ${String(error)}\n`);
  }
}

export function scheduleJobs(bot: Bot, rest: RestClient): () => void {
  const timer = setInterval(() => void runPhraseBroadcastJob(bot, rest), 60_000);
  timer.unref();
  return () => clearInterval(timer);
}
