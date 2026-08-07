import type { Bot } from "grammy";
import type { Dependencies } from "./shared.js";
import {
  authorize,
  pendingHowPromptIds,
  sendHowToSay,
  customTopicRejectionKey,
  sendTopicOpener,
  replyWithPaywall,
  replyWithPracticeFailure,
  applyCorrection,
  sendPracticeReply,
  activePracticeUsers,
  current,
} from "./shared.js";
import {
  MAX_VOICE_DURATION_SECONDS,
  PENDING_AWAITING_CUSTOM_TOPIC,
  PENDING_AWAITING_HOW_TO_SAY,
} from "../../core/constants.js";
import { practiceTopicKeyboard } from "../keyboards.js";
import { RestClientError } from "../../infrastructure/rest-client.js";

export function registerMessages(bot: Bot, dependencies: Dependencies) {
  const { rest, settings, translator, files } = dependencies;
  const token = bot.token;

  bot.on("message:text", async (context, next) => {
    const leadingCommand = context.message.entities?.some(
      (entity) => entity.type === "bot_command" && entity.offset === 0,
    );
    if (leadingCommand) return next();
    const generalUserId = await authorize(context, rest);
    if (generalUserId === null) return;
    const initial = await settings.get(generalUserId);
    if (initial.pending_action === PENDING_AWAITING_HOW_TO_SAY) {
      await settings.clearPendingAction(generalUserId);
      const pending = pendingHowPromptIds.get(generalUserId);
      pendingHowPromptIds.delete(generalUserId);
      if (pending) {
        try {
          const toDelete = [pending.promptId, pending.commandId].filter((id) => id > 0);
          if (toDelete.length > 0) {
            await context.api.deleteMessages(context.chat?.id ?? 0, toDelete);
          }
        } catch {}
      }
      await sendHowToSay(context, rest, translator, initial, generalUserId, context.message.text);
      return;
    }
    if (initial.pending_action === PENDING_AWAITING_CUSTOM_TOPIC) {
      try {
        const prefs = await settings.setCustomTopic(generalUserId, context.message.text);
        await context.reply(
          translator.t(prefs.ui_lang, "topics.custom_set", {
            topic: prefs.session_topic_text ?? "",
          }),
        );
        await sendTopicOpener(context, rest, translator, prefs);
      } catch (error) {
        if (error instanceof RestClientError && error.status === 400) {
          await context.reply(translator.t(initial.ui_lang, customTopicRejectionKey(error.body)), {
            reply_markup: practiceTopicKeyboard(translator, initial.ui_lang),
          });
          return;
        }
        if (error instanceof RestClientError && error.status === 403) {
          await replyWithPaywall(context, error.body, {
            translator,
            uiLang: initial.ui_lang,
          });
          return;
        }
        if (error instanceof RestClientError) {
          await replyWithPracticeFailure(context, {
            translator,
            uiLang: initial.ui_lang,
            key: "error.llm_failed",
          });
          return;
        }
        throw error;
      }
      return;
    }
    const userId = await authorize(context, rest, true);
    if (userId === null) return;
    const prefs = await settings.get(userId);
    if (activePracticeUsers.has(userId)) {
      await context.reply(translator.t(prefs.ui_lang, "error.practice_in_progress"));
      return;
    }
    activePracticeUsers.add(userId);
    const transcriptMessage = await context.reply("…");
    try {
      await context.replyWithChatAction(prefs.reply_mode === "voice" ? "record_voice" : "typing");
      const response = await rest.processMessage(userId, context.message.text);
      await applyCorrection(
        context,
        translator,
        prefs,
        transcriptMessage.message_id,
        context.message.text,
        response.correction,
        "text",
        response.correction_display,
      );
      await new Promise(resolve => setTimeout(resolve, 2000));
      await sendPracticeReply(context, rest, translator, prefs, response);
    } catch (error) {
      if (error instanceof RestClientError && error.status === 403) {
        await replyWithPaywall(context, error.body, {
          translator,
          uiLang: prefs.ui_lang,
          messageId: transcriptMessage.message_id,
        });
        return;
      }
      if (error instanceof RestClientError && error.status === 409) {
        await replyWithPracticeFailure(context, {
          translator,
          uiLang: prefs.ui_lang,
          messageId: transcriptMessage.message_id,
          key: "error.practice_in_progress",
        });
        return;
      }
      if (error instanceof RestClientError) {
        await replyWithPracticeFailure(context, {
          translator,
          uiLang: prefs.ui_lang,
          messageId: transcriptMessage.message_id,
          key: "error.llm_failed",
        });
        return;
      }
      throw error;
    } finally {
      activePracticeUsers.delete(userId);
    }
  });

  bot.on("message:voice", async (context) => {
    const userId = await authorize(context, rest, true);
    if (userId === null) return;
    const prefs = await settings.get(userId);
    if (context.message.voice.duration > MAX_VOICE_DURATION_SECONDS) {
      await context.reply(translator.t(prefs.ui_lang, "error.voice_too_long"));
      return;
    }
    if (activePracticeUsers.has(userId) || (await rest.isPracticeActive(userId))) {
      await context.reply(translator.t(prefs.ui_lang, "error.practice_in_progress"));
      return;
    }
    activePracticeUsers.add(userId);
    await context.replyWithChatAction(prefs.reply_mode === "voice" ? "record_voice" : "typing");
    const transcriptMessage = await context.reply("…");
    try {
      const file = await context.api.getFile(context.message.voice.file_id);
      if (!file.file_path) throw new Error("Telegram voice file path is unavailable");
      const audio = await files!.download(token, file.file_path);
      let transcript;
      try {
        transcript = await rest.transcribeVoice(userId, audio, {
          chatId: context.chat.id,
          messageId: context.message.message_id,
          voiceFileId: context.message.voice.file_id,
        });
      } catch (error) {
        if (error instanceof RestClientError) {
          await replyWithPracticeFailure(context, {
            translator,
            uiLang: prefs.ui_lang,
            messageId: transcriptMessage.message_id,
            key: "error.stt_failed",
          });
          return;
        }
        throw error;
      }
      if (!transcript.text.trim()) {
        await replyWithPracticeFailure(context, {
          translator,
          uiLang: prefs.ui_lang,
          messageId: transcriptMessage.message_id,
          key: "error.stt_empty",
        });
        return;
      }
      await context.replyWithChatAction(prefs.reply_mode === "voice" ? "record_voice" : "typing");
      const response = await rest.processMessage(userId, transcript.text, {
        inputSource: "voice",
        sttMs: transcript.latencyMs,
      });
      await applyCorrection(
        context,
        translator,
        prefs,
        transcriptMessage.message_id,
        transcript.text,
        response.correction,
        "voice",
        response.correction_display,
      );
      await new Promise(resolve => setTimeout(resolve, 2000));
      await sendPracticeReply(context, rest, translator, prefs, response);
    } catch (error) {
      if (error instanceof RestClientError && error.status === 403) {
        await replyWithPaywall(context, error.body, {
          translator,
          uiLang: prefs.ui_lang,
          messageId: transcriptMessage.message_id,
        });
        return;
      }
      if (error instanceof RestClientError && error.status === 409) {
        await replyWithPracticeFailure(context, {
          translator,
          uiLang: prefs.ui_lang,
          messageId: transcriptMessage.message_id,
          key: "error.practice_in_progress",
        });
        return;
      }
      if (error instanceof RestClientError) {
        await replyWithPracticeFailure(context, {
          translator,
          uiLang: prefs.ui_lang,
          messageId: transcriptMessage.message_id,
          key: "error.llm_failed",
        });
        return;
      }
      throw error;
    } finally {
      activePracticeUsers.delete(userId);
    }
  });

  bot.on("message:entities:bot_command", async (context) => {
    const result = await current(context, dependencies);
    if (!result) return;
    await context.reply(translator.t(result[1].ui_lang, "error.unknown_command"));
  });
}
