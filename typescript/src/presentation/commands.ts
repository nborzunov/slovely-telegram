import type { Bot } from "grammy";
import type { BotCommandScope } from "@grammyjs/types";

import type { Translator } from "../application/translator.js";

/** Visible Telegram command menu. `/reset` remains a working alias but is not listed. */
export const VISIBLE_BOT_COMMANDS = ["start", "how", "new", "settings", "help"] as const;

export const BOT_COMMAND_LANGUAGE_CODES = ["en", "sl", "ru"] as const;

/** Scopes private-chat clients actually resolve; default alone is not enough on all clients. */
export const BOT_COMMAND_SCOPES: BotCommandScope[] = [
  { type: "default" },
  { type: "all_private_chats" },
];

export type VisibleBotCommand = (typeof VISIBLE_BOT_COMMANDS)[number];

export function botCommandMenu(
  translator: Translator,
  language = "en",
): Array<{ command: VisibleBotCommand; description: string }> {
  return VISIBLE_BOT_COMMANDS.map((command) => ({
    command,
    description: translator.t(language, `commands.${command}`),
  }));
}

/** Clear and republish the visible command list for every scope/language we support. */
export async function syncBotCommandMenus(bot: Bot, translator: Translator): Promise<void> {
  for (const scope of BOT_COMMAND_SCOPES) {
    await bot.api.deleteMyCommands({ scope });
    for (const language_code of BOT_COMMAND_LANGUAGE_CODES) {
      await bot.api.deleteMyCommands({ scope, language_code });
    }
  }

  for (const scope of BOT_COMMAND_SCOPES) {
    await bot.api.setMyCommands(botCommandMenu(translator, "en"), { scope });
    for (const language_code of BOT_COMMAND_LANGUAGE_CODES) {
      await bot.api.setMyCommands(botCommandMenu(translator, language_code), {
        scope,
        language_code,
      });
    }
  }
}
