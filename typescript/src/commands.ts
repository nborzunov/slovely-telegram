import type { Translator } from "./translator.js";

/** Visible Telegram command menu. `/reset` remains a working alias but is not listed. */
export const VISIBLE_BOT_COMMANDS = ["start", "how", "new", "settings", "help"] as const;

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
