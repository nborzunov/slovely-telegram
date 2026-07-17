import { describe, expect, it, vi } from "vitest";

import { createBot } from "../src/bot.js";
import type { UserSettings } from "../src/models.js";
import type { RestClient } from "../src/rest-client.js";
import type { SettingsService } from "../src/settings-service.js";
import type { Translator } from "../src/translator.js";

const settings: UserSettings = {
  user_id: 99,
  level: "intermediate",
  topic: "everyday",
  corrections: null,
  corrections_explicit: false,
  reply_mode: "text",
  voice_speed: "normal",
  ui_lang: "en",
  explanation_lang: "en",
  explanations_in_your_language: true,
  pronouns: "they",
  session_topic_text: null,
  pending_action: null,
  awaiting_topic_change_opener: false,
};

describe("Telegram bot", () => {
  it("authorizes and serves localized help with feature exposure", async () => {
    const recordFeatureExposure = vi.fn().mockResolvedValue({});
    const rest = {
      telegramServiceUpsert: vi.fn().mockResolvedValue(99),
      checkAccess: vi.fn().mockResolvedValue({ allowed: true }),
      evaluateFeature: vi.fn().mockResolvedValue({ enabled: true, variant_key: "guided" }),
      recordFeatureExposure,
    } as unknown as RestClient;
    const settingsService = {
      get: vi.fn().mockResolvedValue(settings),
    } as unknown as SettingsService;
    const translator = {
      t: (_language: string, key: string) =>
        ({ "help.text": "Classic", "help.v2.guided_tip": "Guided" })[key] ?? key,
    } as unknown as Translator;
    const bot = createBot("123:token", { rest, settings: settingsService, translator });
    bot.botInfo = { id: 123, is_bot: true, first_name: "Chatty", username: "chatty_bot" };
    const calls: Array<{ method: string; payload: unknown }> = [];
    bot.api.config.use((_previous, method, payload) => {
      calls.push({ method, payload });
      return Promise.resolve({
        ok: true,
        result: { message_id: 1, date: 1, chat: { id: 99, type: "private" } },
      });
    });
    await bot.handleUpdate({
      update_id: 1,
      message: {
        message_id: 1,
        date: 1,
        chat: { id: 99, type: "private" },
        from: { id: 99, is_bot: false, first_name: "Nina" },
        text: "/help",
        entities: [{ offset: 0, length: 5, type: "bot_command" }],
      },
    });
    expect(calls.find(({ method }) => method === "sendMessage")?.payload).toMatchObject({
      text: "Classic\n\nGuided",
    });
    expect(recordFeatureExposure).toHaveBeenCalledWith(99, "help-copy-v2", "bot.help", {
      variant: "guided",
    });
  });

  it("edits the transcript with corrections and hides voice reply text behind a button", async () => {
    const putVoiceReplyTranscription = vi.fn().mockResolvedValue(undefined);
    const rest = {
      telegramServiceUpsert: vi.fn().mockResolvedValue(99),
      checkAccess: vi.fn().mockResolvedValue({ allowed: true }),
      processMessage: vi.fn().mockResolvedValue({
        reply: "Kako si?",
        correction: {
          original: "Jaz gre.",
          corrected: "Jaz grem.",
          mistakes: [{ span: "gre", fix: "grem", explanation: "Use first person." }],
        },
        integration_errors: [],
        reply_audio_base64: Buffer.from("audio").toString("base64"),
      }),
      putVoiceReplyTranscription,
    } as unknown as RestClient;
    const voiceSettings = { ...settings, reply_mode: "voice" as const };
    const settingsService = {
      get: vi.fn().mockResolvedValue(voiceSettings),
      effectiveCorrectionMode: vi.fn().mockReturnValue("comprehensive"),
    } as unknown as SettingsService;
    const translator = {
      t: (_language: string, key: string) =>
        ({ "correction.mistakes": "Mistakes", "voice.show_text": "Text" })[key] ?? key,
    } as unknown as Translator;
    const bot = createBot("123:token", { rest, settings: settingsService, translator });
    bot.botInfo = { id: 123, is_bot: true, first_name: "Chatty", username: "chatty_bot" };
    const calls: Array<{ method: string; payload: Record<string, unknown> }> = [];
    bot.api.config.use((_previous, method, payload) => {
      calls.push({ method, payload });
      return Promise.resolve({
        ok: true,
        result: {
          message_id: method === "sendVoice" ? 20 : 10,
          date: 1,
          chat: { id: 99, type: "private" },
        },
      });
    });

    await bot.handleUpdate({
      update_id: 2,
      message: {
        message_id: 2,
        date: 1,
        chat: { id: 99, type: "private" },
        from: { id: 99, is_bot: false, first_name: "Nina" },
        text: "Jaz gre.",
      },
    });

    expect(calls.filter(({ method }) => method === "sendMessage")).toHaveLength(1);
    expect(calls.find(({ method }) => method === "editMessageText")?.payload).toMatchObject({
      message_id: 10,
      parse_mode: "HTML",
    });
    expect(calls.find(({ method }) => method === "editMessageText")?.payload.text).toContain(
      "Mistakes",
    );
    expect(calls.some(({ method }) => method === "sendVoice")).toBe(true);
    expect(calls.find(({ method }) => method === "editMessageReplyMarkup")?.payload).toMatchObject({
      message_id: 20,
      reply_markup: { inline_keyboard: [[{ text: "Text", callback_data: "show_text:20" }]] },
    });
    expect(putVoiceReplyTranscription).toHaveBeenCalledWith(99, 20, "Kako si?");
  });

  it("shows paywall with subscribe button when quota is exceeded", async () => {
    const { RestClientError } = await import("../src/rest-client.js");
    const rest = {
      telegramServiceUpsert: vi.fn().mockResolvedValue(99),
      checkAccess: vi.fn().mockResolvedValue({ allowed: true }),
      processMessage: vi.fn().mockRejectedValue(
        new RestClientError("REST request failed with 403", 403, {
          detail: "You've used all 10 free practice messages.",
          paywall: {
            message: "You've used all 10 free practice messages.",
            checkout_url: "https://checkout.stripe.com/test",
          },
        }),
      ),
    } as unknown as RestClient;
    const settingsService = {
      get: vi.fn().mockResolvedValue(settings),
      effectiveCorrectionMode: vi.fn().mockReturnValue("comprehensive"),
    } as unknown as SettingsService;
    const translator = {
      t: (_language: string, key: string) =>
        ({
          "paywall.message": "Subscribe to continue.",
          "paywall.subscribe_button": "Subscribe",
        })[key] ?? key,
    } as unknown as Translator;
    const bot = createBot("123:token", { rest, settings: settingsService, translator });
    bot.botInfo = { id: 123, is_bot: true, first_name: "Chatty", username: "chatty_bot" };
    const calls: Array<{ method: string; payload: Record<string, unknown> }> = [];
    bot.api.config.use((_previous, method, payload) => {
      calls.push({ method, payload });
      return Promise.resolve({
        ok: true,
        result: { message_id: 10, date: 1, chat: { id: 99, type: "private" } },
      });
    });

    await bot.handleUpdate({
      update_id: 3,
      message: {
        message_id: 3,
        date: 1,
        chat: { id: 99, type: "private" },
        from: { id: 99, is_bot: false, first_name: "Nina" },
        text: "Jaz gre.",
      },
    });

    expect(calls.find(({ method }) => method === "editMessageText")?.payload).toMatchObject({
      message_id: 10,
      text: "You've used all 10 free practice messages.",
      reply_markup: {
        inline_keyboard: [[{ text: "Subscribe", url: "https://checkout.stripe.com/test" }]],
      },
    });
    expect(calls.some(({ method }) => method === "sendVoice")).toBe(false);
  });
});
