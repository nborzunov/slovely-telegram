import type { Bot } from "grammy";
import { RestClientError } from "../../infrastructure/rest-client.js";
import {
  languageKeyboard,
  settingsKeyboard,
} from "../keyboards.js";
import type { Dependencies } from "./shared.js";
import {
  current,
  startConversationReset,
  sendHowToSay,
  pendingHowPromptIds,
} from "./shared.js";

export function registerCommands(bot: Bot, dependencies: Dependencies) {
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
      if (decision.enabled) {
        text += `\n\n${translator.t(prefs.ui_lang, "help.v2.guided_tip")}`;
      }
    } catch (error) {
      if (!(error instanceof RestClientError)) throw error;
    }
    await context.reply(text);
  });

  bot.command("settings", async (context) => {
    const result = await current(context, dependencies);
    if (!result) return;
    const [, prefs] = result;
    await context.reply(translator.t(prefs.ui_lang, "settings.menu_title"), {
      reply_markup: settingsKeyboard(translator, prefs.ui_lang),
    });
  });

  bot.command("reset", async (context) => {
    await startConversationReset(context, rest, translator);
  });

  bot.command("new", async (context) => {
    await startConversationReset(context, rest, translator);
  });

  bot.command("how", async (context) => {
    const result = await current(context, dependencies);
    if (!result) return;
    const [userId, prefs] = result;
    const query = typeof context.match === "string" ? context.match.trim() : "";
    if (!query) {
      const existingPending = pendingHowPromptIds.get(userId);
      if (existingPending) {
        try {
          const toDelete = [existingPending.promptId, existingPending.commandId].filter((id) => id > 0);
          if (toDelete.length > 0) {
            await context.api.deleteMessages(context.chat?.id ?? 0, toDelete);
          }
        } catch {}
      }

      await settings.beginHowToSay(userId);
      const promptMsg = await context.reply(translator.t(prefs.ui_lang, "how.prompt"));
      pendingHowPromptIds.set(userId, {
        promptId: promptMsg.message_id,
        commandId: context.message?.message_id ?? 0,
      });
      return;
    }

    if (prefs.pending_action === 1) { // 1 is PENDING_AWAITING_HOW_TO_SAY
      await settings.clearPendingAction(userId);
      const existingPending = pendingHowPromptIds.get(userId);
      pendingHowPromptIds.delete(userId);
      if (existingPending) {
        try {
          const toDelete = [existingPending.promptId, existingPending.commandId].filter((id) => id > 0);
          if (toDelete.length > 0) {
            await context.api.deleteMessages(context.chat?.id ?? 0, toDelete);
          }
        } catch {}
      }
    }

    await sendHowToSay(context, rest, translator, prefs, userId, query);
  });
}
