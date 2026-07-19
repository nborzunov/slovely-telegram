import type { Bot } from "grammy";

import { createBot } from "../src/bot.js";
import type { RestClient } from "../src/rest-client.js";
import type { SettingsService } from "../src/settings-service.js";
import type { Translator } from "../src/translator.js";

export type CreateTestBotOptions = {
  token?: string;
  rest?: Partial<RestClient> | RestClient;
  settings?: Partial<SettingsService> | SettingsService;
  translator?: Partial<Translator> | Translator;
  adminIds?: ReadonlySet<number>;
};

export type CapturedApiCall = {
  method: string;
  payload: Record<string, unknown>;
};

export type CreateTestBotResult = {
  bot: Bot;
  rest: RestClient;
  settings: SettingsService;
  translator: Translator;
  apiCalls: CapturedApiCall[];
};

export function createTestBot(options: CreateTestBotOptions = {}): CreateTestBotResult {
  const rest = (options.rest ?? {}) as RestClient;
  const settings = (options.settings ?? {}) as SettingsService;
  const translator = (options.translator ?? {
    t: (_language: string, key: string) => key,
  }) as Translator;
  const bot = createBot(options.token ?? "123:token", {
    rest,
    settings,
    translator,
    ...(options.adminIds ? { adminIds: options.adminIds } : {}),
  });
  bot.botInfo = {
    id: 123,
    is_bot: true,
    first_name: "Slovely",
    username: "slovely_bot",
  };
  const apiCalls: CapturedApiCall[] = [];
  bot.api.config.use((_previous, method, payload) => {
    apiCalls.push({ method, payload: payload as Record<string, unknown> });
    return Promise.resolve({
      ok: true,
      result: {
        message_id: method === "sendVoice" ? 20 : 10,
        date: 1,
        chat: { id: 99, type: "private" },
      },
    });
  });
  return { bot, rest, settings, translator, apiCalls };
}
