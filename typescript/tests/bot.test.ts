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
    bot.botInfo = { id: 123, is_bot: true, first_name: "Slovely", username: "slovely_bot" };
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
    bot.botInfo = { id: 123, is_bot: true, first_name: "Slovely", username: "slovely_bot" };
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

  it("opens the main settings menu with /settings", async () => {
    const rest = {
      telegramServiceUpsert: vi.fn().mockResolvedValue(99),
      checkAccess: vi.fn().mockResolvedValue({ allowed: true }),
    } as unknown as RestClient;
    const settingsService = {
      get: vi.fn().mockResolvedValue(settings),
    } as unknown as SettingsService;
    const translator = {
      t: (_language: string, key: string) =>
        (
          ({
            "settings.menu_title": "Settings",
            "settings.interface_language": "Interface language",
            "settings.level": "Level",
            "settings.pronouns": "Pronouns",
            "settings.new_conversation": "New conversation",
            "settings.advanced": "Advanced",
          }) as Record<string, string>
        )[key] ?? key,
    } as unknown as Translator;
    const bot = createBot("123:token", { rest, settings: settingsService, translator });
    bot.botInfo = { id: 123, is_bot: true, first_name: "Slovely", username: "slovely_bot" };
    const calls: Array<{ method: string; payload: Record<string, unknown> }> = [];
    bot.api.config.use((_previous, method, payload) => {
      calls.push({ method, payload });
      return Promise.resolve({
        ok: true,
        result: { message_id: 11, date: 1, chat: { id: 99, type: "private" } },
      });
    });

    await bot.handleUpdate({
      update_id: 4,
      message: {
        message_id: 4,
        date: 1,
        chat: { id: 99, type: "private" },
        from: { id: 99, is_bot: false, first_name: "Nina" },
        text: "/settings",
        entities: [{ offset: 0, length: 9, type: "bot_command" }],
      },
    });

    expect(calls.find(({ method }) => method === "sendMessage")?.payload).toMatchObject({
      text: "Settings",
      reply_markup: {
        inline_keyboard: [
          [{ text: "Interface language", callback_data: "settings:language" }],
          [{ text: "Level", callback_data: "settings:level" }],
          [{ text: "Pronouns", callback_data: "settings:pronouns" }],
          [{ text: "New conversation", callback_data: "settings:new_conversation" }],
          [{ text: "Advanced", callback_data: "settings:advanced" }],
        ],
      },
    });
  });

  it("resets without auto-generating an opener and shows the topic picker", async () => {
    const generateOpener = vi.fn();
    const rest = {
      telegramServiceUpsert: vi.fn().mockResolvedValue(99),
      checkAccess: vi.fn().mockResolvedValue({ allowed: true }),
      getSettings: vi.fn().mockResolvedValue(settings),
      assertCanPractice: vi.fn().mockResolvedValue(undefined),
      resetConversation: vi.fn().mockResolvedValue(settings),
      generateOpener,
    } as unknown as RestClient;
    const settingsService = {} as unknown as SettingsService;
    const translator = {
      t: (_language: string, key: string) =>
        (
          ({
            "reset.done": "Choose a topic",
            "topics.everyday": "Everyday chat",
            "topics.food": "Food & cafes",
            "topics.shopping": "Shopping & errands",
            "topics.housing": "Home & housing",
            "topics.work": "Work & studies",
            "topics.health": "Health & official errands",
            "topics.custom": "Write your own",
          }) as Record<string, string>
        )[key] ?? key,
    } as unknown as Translator;
    const bot = createBot("123:token", { rest, settings: settingsService, translator });
    bot.botInfo = { id: 123, is_bot: true, first_name: "Slovely", username: "slovely_bot" };
    const calls: Array<{ method: string; payload: Record<string, unknown> }> = [];
    bot.api.config.use((_previous, method, payload) => {
      calls.push({ method, payload });
      return Promise.resolve({
        ok: true,
        result: { message_id: 12, date: 1, chat: { id: 99, type: "private" } },
      });
    });

    await bot.handleUpdate({
      update_id: 5,
      message: {
        message_id: 5,
        date: 1,
        chat: { id: 99, type: "private" },
        from: { id: 99, is_bot: false, first_name: "Nina" },
        text: "/reset",
        entities: [{ offset: 0, length: 6, type: "bot_command" }],
      },
    });

    expect(calls.find(({ method }) => method === "sendMessage")?.payload).toMatchObject({
      text: "Choose a topic",
      reply_markup: {
        inline_keyboard: [
          [
            { text: "Everyday chat", callback_data: "topic:everyday" },
            { text: "Food & cafes", callback_data: "topic:food" },
          ],
          [
            { text: "Shopping & errands", callback_data: "topic:shopping" },
            { text: "Home & housing", callback_data: "topic:housing" },
          ],
          [
            { text: "Work & studies", callback_data: "topic:work" },
            { text: "Health & official errands", callback_data: "topic:health" },
          ],
          [{ text: "Write your own", callback_data: "topic_custom" }],
        ],
      },
    });
    expect(generateOpener).not.toHaveBeenCalled();
  });

  it("treats /new as Conversation Reset with the topic picker", async () => {
    const generateOpener = vi.fn();
    const resetConversation = vi.fn().mockResolvedValue(settings);
    const rest = {
      telegramServiceUpsert: vi.fn().mockResolvedValue(99),
      checkAccess: vi.fn().mockResolvedValue({ allowed: true }),
      getSettings: vi.fn().mockResolvedValue(settings),
      assertCanPractice: vi.fn().mockResolvedValue(undefined),
      resetConversation,
      generateOpener,
    } as unknown as RestClient;
    const settingsService = {} as unknown as SettingsService;
    const translator = {
      t: (_language: string, key: string) =>
        (
          ({
            "reset.done": "Choose a topic",
            "topics.everyday": "Everyday chat",
            "topics.food": "Food & cafes",
            "topics.shopping": "Shopping & errands",
            "topics.housing": "Home & housing",
            "topics.work": "Work & studies",
            "topics.health": "Health & official errands",
            "topics.custom": "Write your own",
          }) as Record<string, string>
        )[key] ?? key,
    } as unknown as Translator;
    const bot = createBot("123:token", { rest, settings: settingsService, translator });
    bot.botInfo = { id: 123, is_bot: true, first_name: "Slovely", username: "slovely_bot" };
    const calls: Array<{ method: string; payload: Record<string, unknown> }> = [];
    bot.api.config.use((_previous, method, payload) => {
      calls.push({ method, payload });
      return Promise.resolve({
        ok: true,
        result: { message_id: 12, date: 1, chat: { id: 99, type: "private" } },
      });
    });

    await bot.handleUpdate({
      update_id: 15,
      message: {
        message_id: 15,
        date: 1,
        chat: { id: 99, type: "private" },
        from: { id: 99, is_bot: false, first_name: "Nina" },
        text: "/new",
        entities: [{ offset: 0, length: 4, type: "bot_command" }],
      },
    });

    expect(resetConversation).toHaveBeenCalledWith(99);
    expect(calls.find(({ method }) => method === "sendMessage")?.payload).toMatchObject({
      text: "Choose a topic",
    });
    expect(generateOpener).not.toHaveBeenCalled();
  });

  it("shows the Premium card for /new when practice is unavailable", async () => {
    const { RestClientError } = await import("../src/rest-client.js");
    const resetConversation = vi.fn();
    const rest = {
      telegramServiceUpsert: vi.fn().mockResolvedValue(99),
      checkAccess: vi.fn().mockResolvedValue({ allowed: true }),
      getSettings: vi.fn().mockResolvedValue(settings),
      assertCanPractice: vi.fn().mockRejectedValue(
        new RestClientError("REST request failed with 403", 403, {
          detail: "Payment required",
          paywall: {
            message: "Continue with Premium",
            checkout_url: "https://checkout.stripe.com/test",
          },
        }),
      ),
      resetConversation,
    } as unknown as RestClient;
    const settingsService = {
      get: vi.fn().mockResolvedValue(settings),
    } as unknown as SettingsService;
    const translator = {
      t: (_language: string, key: string) =>
        ({ "paywall.subscribe_button": "Continue with Premium" })[key] ?? key,
    } as unknown as Translator;
    const bot = createBot("123:token", { rest, settings: settingsService, translator });
    bot.botInfo = { id: 123, is_bot: true, first_name: "Slovely", username: "slovely_bot" };
    const calls: Array<{ method: string; payload: Record<string, unknown> }> = [];
    bot.api.config.use((_previous, method, payload) => {
      calls.push({ method, payload });
      return Promise.resolve({
        ok: true,
        result: { message_id: 12, date: 1, chat: { id: 99, type: "private" } },
      });
    });

    await bot.handleUpdate({
      update_id: 19,
      message: {
        message_id: 19,
        date: 1,
        chat: { id: 99, type: "private" },
        from: { id: 99, is_bot: false, first_name: "Nina" },
        text: "/new",
        entities: [{ offset: 0, length: 4, type: "bot_command" }],
      },
    });

    expect(resetConversation).not.toHaveBeenCalled();
    expect(calls.find(({ method }) => method === "sendMessage")?.payload).toMatchObject({
      text: "Continue with Premium",
      reply_markup: {
        inline_keyboard: [
          [{ text: "Continue with Premium", url: "https://checkout.stripe.com/test" }],
        ],
      },
    });
  });

  it("starts Conversation Reset from Settings → New conversation", async () => {
    const generateOpener = vi.fn();
    const resetConversation = vi.fn().mockResolvedValue(settings);
    const rest = {
      telegramServiceUpsert: vi.fn().mockResolvedValue(99),
      checkAccess: vi.fn().mockResolvedValue({ allowed: true }),
      getSettings: vi.fn().mockResolvedValue(settings),
      assertCanPractice: vi.fn().mockResolvedValue(undefined),
      resetConversation,
      generateOpener,
    } as unknown as RestClient;
    const settingsService = {
      get: vi.fn().mockResolvedValue(settings),
    } as unknown as SettingsService;
    const translator = {
      t: (_language: string, key: string) =>
        (
          ({
            "reset.done": "Choose a topic",
            "topics.everyday": "Everyday chat",
            "topics.food": "Food & cafes",
            "topics.shopping": "Shopping & errands",
            "topics.housing": "Home & housing",
            "topics.work": "Work & studies",
            "topics.health": "Health & official errands",
            "topics.custom": "Write your own",
          }) as Record<string, string>
        )[key] ?? key,
    } as unknown as Translator;
    const bot = createBot("123:token", { rest, settings: settingsService, translator });
    bot.botInfo = { id: 123, is_bot: true, first_name: "Slovely", username: "slovely_bot" };
    const calls: Array<{ method: string; payload: Record<string, unknown> }> = [];
    bot.api.config.use((_previous, method, payload) => {
      calls.push({ method, payload });
      return Promise.resolve({
        ok: true,
        result: { message_id: 12, date: 1, chat: { id: 99, type: "private" } },
      });
    });

    await bot.handleUpdate({
      update_id: 16,
      callback_query: {
        id: "settings-new",
        from: { id: 99, is_bot: false, first_name: "Nina" },
        data: "settings:new_conversation",
        chat_instance: "1",
        message: {
          message_id: 16,
          date: 1,
          chat: { id: 99, type: "private" },
          text: "Settings",
        },
      },
    });

    expect(resetConversation).toHaveBeenCalledWith(99);
    expect(calls.find(({ method }) => method === "editMessageText")?.payload).toMatchObject({
      text: "Choose a topic",
    });
    expect(generateOpener).not.toHaveBeenCalled();
  });

  it("sends a preset topic opener without a topic-set confirmation", async () => {
    const generateOpener = vi.fn().mockResolvedValue({
      reply: "Kako si danes?",
      correction: null,
      reply_audio_base64: null,
      tts_failed: false,
      integration_errors: [],
    });
    const rest = {
      telegramServiceUpsert: vi.fn().mockResolvedValue(99),
      checkAccess: vi.fn().mockResolvedValue({ allowed: true }),
      generateOpener,
      createAnalyticsEvent: vi.fn().mockResolvedValue(undefined),
    } as unknown as RestClient;
    const settingsService = {
      setTopic: vi.fn().mockResolvedValue({ ...settings, topic: "food" }),
    } as unknown as SettingsService;
    const translator = {
      t: (_language: string, key: string) => key,
    } as unknown as Translator;
    const bot = createBot("123:token", { rest, settings: settingsService, translator });
    bot.botInfo = { id: 123, is_bot: true, first_name: "Slovely", username: "slovely_bot" };
    const calls: Array<{ method: string; payload: Record<string, unknown> }> = [];
    bot.api.config.use((_previous, method, payload) => {
      calls.push({ method, payload });
      return Promise.resolve({
        ok: true,
        result: { message_id: 20, date: 1, chat: { id: 99, type: "private" } },
      });
    });

    await bot.handleUpdate({
      update_id: 17,
      callback_query: {
        id: "topic-food",
        from: { id: 99, is_bot: false, first_name: "Nina" },
        data: "topic:food",
        chat_instance: "1",
        message: {
          message_id: 17,
          date: 1,
          chat: { id: 99, type: "private" },
          text: "Choose a topic",
        },
      },
    });

    expect(generateOpener).toHaveBeenCalledWith(99);
    expect(calls.find(({ method }) => method === "sendMessage")?.payload).toMatchObject({
      text: "Kako si danes?",
    });
    expect(
      calls.some(
        ({ method, payload }) =>
          method === "editMessageText" && String(payload.text ?? "").includes("Topic set"),
      ),
    ).toBe(false);
  });

  it("falls back to the topic picker when a custom topic is rejected", async () => {
    const { RestClientError } = await import("../src/rest-client.js");
    const generateOpener = vi.fn();
    const rest = {
      telegramServiceUpsert: vi.fn().mockResolvedValue(99),
      checkAccess: vi.fn().mockResolvedValue({ allowed: true }),
      generateOpener,
    } as unknown as RestClient;
    const settingsService = {
      beginCustomTopic: vi
        .fn()
        .mockResolvedValue({ ...settings, pending_action: "awaiting_custom_topic" }),
      get: vi.fn().mockResolvedValue({ ...settings, pending_action: "awaiting_custom_topic" }),
      setCustomTopic: vi
        .fn()
        .mockRejectedValue(
          new RestClientError("REST request failed with 400", 400, { reason: "unsafe" }),
        ),
    } as unknown as SettingsService;
    const translator = {
      t: (_language: string, key: string) =>
        (
          ({
            "topics.custom_prompt": "Send a topic",
            "topics.custom_rejected": "Pick another topic",
            "topics.everyday": "Everyday chat",
            "topics.food": "Food & cafes",
            "topics.shopping": "Shopping & errands",
            "topics.housing": "Home & housing",
            "topics.work": "Work & studies",
            "topics.health": "Health & official errands",
            "topics.custom": "Write your own",
          }) as Record<string, string>
        )[key] ?? key,
    } as unknown as Translator;
    const bot = createBot("123:token", { rest, settings: settingsService, translator });
    bot.botInfo = { id: 123, is_bot: true, first_name: "Slovely", username: "slovely_bot" };
    const calls: Array<{ method: string; payload: Record<string, unknown> }> = [];
    bot.api.config.use((_previous, method, payload) => {
      calls.push({ method, payload });
      return Promise.resolve({
        ok: true,
        result: { message_id: 13, date: 1, chat: { id: 99, type: "private" } },
      });
    });

    await bot.handleUpdate({
      update_id: 6,
      callback_query: {
        id: "topic-custom",
        from: { id: 99, is_bot: false, first_name: "Nina" },
        chat_instance: "1",
        data: "topic_custom",
        message: {
          message_id: 13,
          date: 1,
          chat: { id: 99, type: "private" },
          text: "Choose a topic",
        },
      },
    });
    await bot.handleUpdate({
      update_id: 7,
      message: {
        message_id: 7,
        date: 1,
        chat: { id: 99, type: "private" },
        from: { id: 99, is_bot: false, first_name: "Nina" },
        text: "unsafe topic",
      },
    });

    expect(
      calls.find(
        ({ method, payload }) => method === "sendMessage" && payload.text === "Pick another topic",
      ),
    ).toMatchObject({
      method: "sendMessage",
      payload: {
        text: "Pick another topic",
        reply_markup: {
          inline_keyboard: [
            [
              { text: "Everyday chat", callback_data: "topic:everyday" },
              { text: "Food & cafes", callback_data: "topic:food" },
            ],
            [
              { text: "Shopping & errands", callback_data: "topic:shopping" },
              { text: "Home & housing", callback_data: "topic:housing" },
            ],
            [
              { text: "Work & studies", callback_data: "topic:work" },
              { text: "Health & official errands", callback_data: "topic:health" },
            ],
            [{ text: "Write your own", callback_data: "topic_custom" }],
          ],
        },
      },
    });
    expect(generateOpener).not.toHaveBeenCalled();
  });

  it("opens advanced settings and records analytics", async () => {
    const createAnalyticsEvent = vi.fn().mockResolvedValue(1);
    const rest = {
      telegramServiceUpsert: vi.fn().mockResolvedValue(99),
      checkAccess: vi.fn().mockResolvedValue({ allowed: true }),
      createAnalyticsEvent,
    } as unknown as RestClient;
    const settingsService = {
      get: vi.fn().mockResolvedValue(settings),
    } as unknown as SettingsService;
    const translator = {
      t: (_language: string, key: string) =>
        (
          ({
            "settings.advanced_title": "Advanced settings",
            "reply_mode.choose": "Choose reply mode",
            "voice_speed.choose": "Choose voice speed",
            "settings.explanations": "Mistake explanations",
          }) as Record<string, string>
        )[key] ?? key,
    } as unknown as Translator;
    const bot = createBot("123:token", { rest, settings: settingsService, translator });
    bot.botInfo = { id: 123, is_bot: true, first_name: "Slovely", username: "slovely_bot" };
    const calls: Array<{ method: string; payload: Record<string, unknown> }> = [];
    bot.api.config.use((_previous, method, payload) => {
      calls.push({ method, payload });
      return Promise.resolve({
        ok: true,
        result: { message_id: 14, date: 1, chat: { id: 99, type: "private" } },
      });
    });

    await bot.handleUpdate({
      update_id: 8,
      callback_query: {
        id: "settings-advanced",
        from: { id: 99, is_bot: false, first_name: "Nina" },
        chat_instance: "1",
        data: "settings:advanced",
        message: {
          message_id: 14,
          date: 1,
          chat: { id: 99, type: "private" },
          text: "Settings",
        },
      },
    });

    expect(createAnalyticsEvent).toHaveBeenCalledWith("bot.settings.advanced.opened", 99);
    expect(calls.find(({ method }) => method === "editMessageText")?.payload).toMatchObject({
      message_id: 14,
      text: "Advanced settings",
      reply_markup: {
        inline_keyboard: [
          [{ text: "Choose reply mode", callback_data: "settings:reply_mode" }],
          [{ text: "Choose voice speed", callback_data: "settings:voice_speed" }],
          [{ text: "Mistake explanations", callback_data: "settings:explanations" }],
        ],
      },
    });
  });

  it("shows paywall with Continue with Premium button when quota is exceeded", async () => {
    const { RestClientError } = await import("../src/rest-client.js");
    const rest = {
      telegramServiceUpsert: vi.fn().mockResolvedValue(99),
      checkAccess: vi.fn().mockResolvedValue({ allowed: true }),
      processMessage: vi.fn().mockRejectedValue(
        new RestClientError("REST request failed with 403", 403, {
          detail:
            "✨ Continue with Premium\n\nYou've used all 10 free practice turns. Subscribe to keep chatting with Slovely.",
          paywall: {
            message:
              "✨ Continue with Premium\n\nYou've used all 10 free practice turns. Subscribe to keep chatting with Slovely.",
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
          "correction.mistakes": "Mistakes",
          "voice.show_text": "Text",
          "paywall.subscribe_button": "Continue with Premium",
        })[key] ?? key,
    } as unknown as Translator;
    const bot = createBot("123:token", { rest, settings: settingsService, translator });
    bot.botInfo = { id: 123, is_bot: true, first_name: "Slovely", username: "slovely_bot" };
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
      text: "✨ Continue with Premium\n\nYou've used all 10 free practice turns. Subscribe to keep chatting with Slovely.",
      reply_markup: {
        inline_keyboard: [
          [{ text: "Continue with Premium", url: "https://checkout.stripe.com/test" }],
        ],
      },
    });
    expect(calls.some(({ method }) => method === "sendVoice")).toBe(false);
  });

  it("shows the Premium card instead of an opener when practice is unavailable", async () => {
    const { RestClientError } = await import("../src/rest-client.js");
    const rest = {
      telegramServiceUpsert: vi.fn().mockResolvedValue(99),
      checkAccess: vi.fn().mockResolvedValue({ allowed: true }),
      createAnalyticsEvent: vi.fn().mockResolvedValue(undefined),
      generateOpener: vi.fn().mockRejectedValue(
        new RestClientError("REST request failed with 403", 403, {
          detail:
            "✨ Continue with Premium\n\nYou've used all 10 free practice turns. Subscribe to keep chatting with Slovely.",
          paywall: {
            message:
              "✨ Continue with Premium\n\nYou've used all 10 free practice turns. Subscribe to keep chatting with Slovely.",
            checkout_url: "https://checkout.stripe.com/test",
          },
        }),
      ),
    } as unknown as RestClient;
    const settingsService = {
      setTopic: vi.fn().mockResolvedValue({ ...settings, topic: "food" }),
    } as unknown as SettingsService;
    const translator = {
      t: (_language: string, key: string, parameters: Record<string, string> = {}) =>
        (
          ({
            "settings.topic_set": `Topic set to ${parameters.topic ?? ""}.`,
            "topics.food": "Food & cafes",
            "paywall.subscribe_button": "Continue with Premium",
          }) as Record<string, string>
        )[key] ?? key,
    } as unknown as Translator;
    const bot = createBot("123:token", { rest, settings: settingsService, translator });
    bot.botInfo = { id: 123, is_bot: true, first_name: "Slovely", username: "slovely_bot" };
    const calls: Array<{ method: string; payload: Record<string, unknown> }> = [];
    bot.api.config.use((_previous, method, payload) => {
      calls.push({ method, payload });
      return Promise.resolve({
        ok: true,
        result: { message_id: 10, date: 1, chat: { id: 99, type: "private" } },
      });
    });

    await bot.handleUpdate({
      update_id: 4,
      callback_query: {
        id: "cb-1",
        from: { id: 99, is_bot: false, first_name: "Nina" },
        chat_instance: "1",
        data: "topic:food",
        message: {
          message_id: 5,
          date: 1,
          chat: { id: 99, type: "private" },
          text: "Choose a topic",
        },
      },
    });

    expect(rest.generateOpener).toHaveBeenCalledWith(99);
    expect(calls.find(({ method }) => method === "sendMessage")?.payload).toMatchObject({
      text: "✨ Continue with Premium\n\nYou've used all 10 free practice turns. Subscribe to keep chatting with Slovely.",
      reply_markup: {
        inline_keyboard: [
          [{ text: "Continue with Premium", url: "https://checkout.stripe.com/test" }],
        ],
      },
    });
  });

  it.each([
    {
      uiLang: "sl",
      button: "Nadaljuj s Premium",
      message:
        "✨ Nadaljuj s Premium\n\nPorabil si vseh 10 brezplačnih vaj. Naroči se, da lahko nadaljuješ klepet s Slovely.",
    },
    {
      uiLang: "ru",
      button: "Продолжить с Premium",
      message:
        "✨ Продолжить с Premium\n\nТы использовал все 10 бесплатных практических ходов. Оформи подписку, чтобы продолжить общение со Slovely.",
    },
  ] as const)(
    "shows the localized Premium subscribe button for $uiLang",
    async ({ uiLang, button, message }) => {
      const { RestClientError } = await import("../src/rest-client.js");
      const rest = {
        telegramServiceUpsert: vi.fn().mockResolvedValue(99),
        checkAccess: vi.fn().mockResolvedValue({ allowed: true }),
        processMessage: vi.fn().mockRejectedValue(
          new RestClientError("REST request failed with 403", 403, {
            detail: message,
            paywall: { message, checkout_url: "https://checkout.stripe.com/test" },
          }),
        ),
      } as unknown as RestClient;
      const settingsService = {
        get: vi.fn().mockResolvedValue({ ...settings, ui_lang: uiLang }),
        effectiveCorrectionMode: vi.fn().mockReturnValue("comprehensive"),
      } as unknown as SettingsService;
      const translator = {
        t: (language: string, key: string) => {
          expect(language).toBe(uiLang);
          return (
            (
              {
                "paywall.subscribe_button": button,
                "correction.mistakes": "Mistakes",
                "voice.show_text": "Text",
              } as Record<string, string>
            )[key] ?? key
          );
        },
      } as unknown as Translator;
      const bot = createBot("123:token", { rest, settings: settingsService, translator });
      bot.botInfo = { id: 123, is_bot: true, first_name: "Slovely", username: "slovely_bot" };
      const calls: Array<{ method: string; payload: Record<string, unknown> }> = [];
      bot.api.config.use((_previous, method, payload) => {
        calls.push({ method, payload });
        return Promise.resolve({
          ok: true,
          result: { message_id: 10, date: 1, chat: { id: 99, type: "private" } },
        });
      });

      await bot.handleUpdate({
        update_id: 30,
        message: {
          message_id: 30,
          date: 1,
          chat: { id: 99, type: "private" },
          from: { id: 99, is_bot: false, first_name: "Nina" },
          text: "Jaz gre.",
        },
      });

      expect(calls.find(({ method }) => method === "editMessageText")?.payload).toMatchObject({
        text: message,
        reply_markup: {
          inline_keyboard: [[{ text: button, url: "https://checkout.stripe.com/test" }]],
        },
      });
    },
  );

  it("returns a How-to-Say card for /how with text without starting practice", async () => {
    const howToSay = vi.fn().mockResolvedValue({
      query: "cheers",
      phrase_text: "Na zdravje!",
      translation: "Cheers!",
      examples: ["Na zdravje! (Cheers!)"],
      card_html: "🌟 <b>How to say</b> 🌟\n\n<i>Na zdravje!</i>",
    });
    const processMessage = vi.fn();
    const rest = {
      telegramServiceUpsert: vi.fn().mockResolvedValue(99),
      checkAccess: vi.fn().mockResolvedValue({ allowed: true }),
      howToSay,
      processMessage,
    } as unknown as RestClient;
    const settingsService = {
      get: vi.fn().mockResolvedValue(settings),
    } as unknown as SettingsService;
    const translator = {
      t: (_language: string, key: string) => key,
    } as unknown as Translator;
    const bot = createBot("123:token", { rest, settings: settingsService, translator });
    bot.botInfo = { id: 123, is_bot: true, first_name: "Slovely", username: "slovely_bot" };
    const calls: Array<{ method: string; payload: Record<string, unknown> }> = [];
    bot.api.config.use((_previous, method, payload) => {
      calls.push({ method, payload });
      return Promise.resolve({
        ok: true,
        result: { message_id: 1, date: 1, chat: { id: 99, type: "private" } },
      });
    });

    await bot.handleUpdate({
      update_id: 20,
      message: {
        message_id: 20,
        date: 1,
        chat: { id: 99, type: "private" },
        from: { id: 99, is_bot: false, first_name: "Nina" },
        text: "/how cheers",
        entities: [{ offset: 0, length: 4, type: "bot_command" }],
      },
    });

    expect(howToSay).toHaveBeenCalledWith(99, "cheers");
    expect(processMessage).not.toHaveBeenCalled();
    expect(calls.find(({ method }) => method === "sendMessage")?.payload).toMatchObject({
      text: "🌟 <b>How to say</b> 🌟\n\n<i>Na zdravje!</i>",
      parse_mode: "HTML",
    });
  });

  it("prompts then captures bare /how as a one-shot How-to-Say query", async () => {
    const howToSay = vi.fn().mockResolvedValue({
      query: "where is the pharmacy",
      phrase_text: "Kje je lekarna?",
      translation: "Where is the pharmacy?",
      examples: ["Kje je lekarna? (Where is the pharmacy?)"],
      card_html: "card",
    });
    const beginHowToSay = vi.fn().mockResolvedValue({
      ...settings,
      pending_action: "awaiting_how_to_say",
    });
    const clearPendingAction = vi.fn().mockResolvedValue(settings);
    const processMessage = vi.fn();
    const rest = {
      telegramServiceUpsert: vi.fn().mockResolvedValue(99),
      checkAccess: vi.fn().mockResolvedValue({ allowed: true }),
      howToSay,
      processMessage,
    } as unknown as RestClient;
    const settingsService = {
      get: vi
        .fn()
        .mockResolvedValueOnce(settings)
        .mockResolvedValueOnce({ ...settings, pending_action: "awaiting_how_to_say" }),
      beginHowToSay,
      clearPendingAction,
    } as unknown as SettingsService;
    const translator = {
      t: (_language: string, key: string) =>
        ({ "how.prompt": "What do you want to say?" })[key] ?? key,
    } as unknown as Translator;
    const bot = createBot("123:token", { rest, settings: settingsService, translator });
    bot.botInfo = { id: 123, is_bot: true, first_name: "Slovely", username: "slovely_bot" };
    const calls: Array<{ method: string; payload: Record<string, unknown> }> = [];
    bot.api.config.use((_previous, method, payload) => {
      calls.push({ method, payload });
      return Promise.resolve({
        ok: true,
        result: { message_id: 1, date: 1, chat: { id: 99, type: "private" } },
      });
    });

    await bot.handleUpdate({
      update_id: 21,
      message: {
        message_id: 21,
        date: 1,
        chat: { id: 99, type: "private" },
        from: { id: 99, is_bot: false, first_name: "Nina" },
        text: "/how",
        entities: [{ offset: 0, length: 4, type: "bot_command" }],
      },
    });
    expect(beginHowToSay).toHaveBeenCalledWith(99);
    expect(calls.find(({ method }) => method === "sendMessage")?.payload).toMatchObject({
      text: "What do you want to say?",
    });

    await bot.handleUpdate({
      update_id: 22,
      message: {
        message_id: 22,
        date: 1,
        chat: { id: 99, type: "private" },
        from: { id: 99, is_bot: false, first_name: "Nina" },
        text: "where is the pharmacy",
      },
    });
    expect(clearPendingAction).toHaveBeenCalledWith(99);
    expect(howToSay).toHaveBeenCalledWith(99, "where is the pharmacy");
    expect(processMessage).not.toHaveBeenCalled();
  });

  it("shows the Premium card when How-to-Say is blocked", async () => {
    const { RestClientError } = await import("../src/rest-client.js");
    const rest = {
      telegramServiceUpsert: vi.fn().mockResolvedValue(99),
      checkAccess: vi.fn().mockResolvedValue({ allowed: true }),
      howToSay: vi.fn().mockRejectedValue(
        new RestClientError("REST request failed with 403", 403, {
          detail: "Premium required",
          paywall: {
            message: "Premium required",
            checkout_url: "https://checkout.stripe.com/test",
          },
        }),
      ),
    } as unknown as RestClient;
    const settingsService = {
      get: vi.fn().mockResolvedValue(settings),
    } as unknown as SettingsService;
    const translator = {
      t: (_language: string, key: string) =>
        ({ "paywall.subscribe_button": "Subscribe" })[key] ?? key,
    } as unknown as Translator;
    const bot = createBot("123:token", { rest, settings: settingsService, translator });
    bot.botInfo = { id: 123, is_bot: true, first_name: "Slovely", username: "slovely_bot" };
    const calls: Array<{ method: string; payload: Record<string, unknown> }> = [];
    bot.api.config.use((_previous, method, payload) => {
      calls.push({ method, payload });
      return Promise.resolve({
        ok: true,
        result: { message_id: 1, date: 1, chat: { id: 99, type: "private" } },
      });
    });

    await bot.handleUpdate({
      update_id: 23,
      message: {
        message_id: 23,
        date: 1,
        chat: { id: 99, type: "private" },
        from: { id: 99, is_bot: false, first_name: "Nina" },
        text: "/how hello",
        entities: [{ offset: 0, length: 4, type: "bot_command" }],
      },
    });

    expect(calls.find(({ method }) => method === "sendMessage")?.payload).toMatchObject({
      text: "Premium required",
      reply_markup: {
        inline_keyboard: [[{ text: "Subscribe", url: "https://checkout.stripe.com/test" }]],
      },
    });
  });
});
