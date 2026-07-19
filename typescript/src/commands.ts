import type { Bot } from "grammy";

import type { Translator } from "./translator.js";

/** Visible Telegram command menu. `/reset` remains a working alias but is not listed. */
export const VISIBLE_BOT_COMMANDS = ["start", "how", "new", "settings", "help"] as const;

export const BOT_COMMAND_LANGUAGE_CODES = ["en", "sl", "ru"] as const;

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

/** Clear stale language-scoped menus, then publish default + EN/SL/RU lists including `/how`. */
export async function syncBotCommandMenus(bot: Bot, translator: Translator): Promise<void> {
  await bot.api.deleteMyCommands();
  for (const language_code of BOT_COMMAND_LANGUAGE_CODES) {
    await bot.api.deleteMyCommands({ language_code });
  }
  await bot.api.setMyCommands(botCommandMenu(translator, "en"));
  for (const language_code of BOT_COMMAND_LANGUAGE_CODES) {
    await bot.api.setMyCommands(botCommandMenu(translator, language_code), { language_code });
  }
}
