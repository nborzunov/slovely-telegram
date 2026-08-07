import { Bot } from "grammy";
import { notifyAdmins } from "../infrastructure/admin-notify.js";
import { createTelegramCdnFileStore } from "../infrastructure/telegram-file-store.js";
import type { Dependencies } from "./handlers/shared.js";
import { formatBotError } from "./handlers/shared.js";
import { registerCommands } from "./handlers/commands.js";
import { registerCallbacks } from "./handlers/callbacks.js";
import { registerMessages } from "./handlers/messages.js";

export type { Dependencies } from "./handlers/shared.js";

export function createBot(token: string, dependencies: Omit<Dependencies, "files"> & { files?: Dependencies["files"] }): Bot {
  const files = dependencies.files ?? createTelegramCdnFileStore();
  const botDependencies: Dependencies = { ...dependencies, files };
  const bot = new Bot(token);

  registerCommands(bot, botDependencies);
  registerCallbacks(bot, botDependencies);
  registerMessages(bot, botDependencies);

  bot.catch(({ error }) => {
    const message = formatBotError(error);
    process.stderr.write(`${message}\n`);
    void notifyAdmins(bot, botDependencies.adminIds ?? new Set(), message);
  });
  return bot;
}
