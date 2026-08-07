import type { Bot } from "grammy";

export async function notifyAdmins(
  bot: Bot,
  adminIds: ReadonlySet<number>,
  message: string,
): Promise<void> {
  await Promise.allSettled([...adminIds].map((chatId) => bot.api.sendMessage(chatId, message)));
}
