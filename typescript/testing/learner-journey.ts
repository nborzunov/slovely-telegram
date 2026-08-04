import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { prepareBot, type Chats, type User } from "grammy-testing";
import type { Bot } from "grammy";

import { createBot } from "../src/bot.js";
import { deliverPendingOutreach } from "../src/jobs.js";
import { RestClient } from "../src/rest-client.js";
import { SettingsService } from "../src/settings-service.js";
import { createFixtureFileStore } from "../src/telegram-file-store.js";
import { Translator } from "../src/translator.js";

const here = dirname(fileURLToPath(import.meta.url));
const packageRoot = join(here, "../..");
const localesDir = join(packageRoot, "locales");
const voiceSamplePath = join(
  packageRoot,
  "../slovely-rest/eval/stt_samples/pronunciation_sl_jutri_bom_poslal_zvočne_datoteke.mp3",
);

export type LearnerJourney = {
  bot: Bot;
  chats: Chats;
  user: User;
  rest: RestClient;
  settings: SettingsService;
  translator: Translator;
  telegramId: number;
  onboard: () => Promise<void>;
  deliverOutreach: () => Promise<void>;
};

export function e2eRestConfig(): { restUrl: string; token: string } {
  const restUrl = (
    process.env.SLOVELY_REST_URL ??
    process.env.REST_URL ??
    "http://127.0.0.1:8080"
  ).replace(/\/$/, "");
  const token = process.env.TELEGRAM_REST_API_TOKEN ?? process.env.SLOVELY_REST_API_TOKEN ?? "";
  if (!token) {
    throw new Error(
      "TELEGRAM_REST_API_TOKEN or SLOVELY_REST_API_TOKEN is required for Telegram E2E",
    );
  }
  return { restUrl, token };
}

export async function assertRestReady(): Promise<void> {
  const { restUrl } = e2eRestConfig();
  const response = await fetch(`${restUrl}/ready`);
  if (!response.ok) throw new Error(`REST not ready at ${restUrl}/ready (${response.status})`);
}

let telegramIdSeq = Date.now() % 1_000_000_000;

export async function createLearnerJourney(
  options: { telegramId?: number; firstName?: string } = {},
): Promise<LearnerJourney> {
  await assertRestReady();
  const { restUrl, token } = e2eRestConfig();
  const telegramId = options.telegramId ?? (telegramIdSeq += 1);
  const voiceBytes = new Uint8Array(await readFile(voiceSamplePath));
  const rest = new RestClient(restUrl, token);
  const settings = new SettingsService(rest);
  const translator = new Translator(localesDir);
  const bot = createBot(process.env.TELEGRAM_BOT_TOKEN ?? "123456:E2E-TEST-TOKEN", {
    rest,
    settings,
    translator,
    files: createFixtureFileStore(voiceBytes),
  });
  const { chats } = await prepareBot(bot, {
    responses: {
      getFile: {
        file_id: "e2e-voice",
        file_unique_id: "e2e-voice-unique",
        file_path: "voice/e2e.oga",
      },
    },
  });
  const user = chats.newUser({
    id: telegramId,
    first_name: options.firstName ?? "E2E Learner",
    username: `e2e_${telegramId}`,
  });

  async function onboard(): Promise<void> {
    await user.sendCommand("/start");
    await chats.idle();
    await user.sendCallbackQuery("ui_lang:en");
    await chats.idle();
    await user.sendCallbackQuery("level:beginner");
    await chats.idle();
    await user.sendCallbackQuery("pronouns:they");
    await chats.idle();
    const userId = await rest.telegramServiceUpsert(telegramId, {
      username: `e2e_${telegramId}`,
      firstName: options.firstName ?? "E2E Learner",
    });
    const prefs = await settings.get(userId);
    if (prefs.pronouns === null) {
      throw new Error("onboarding did not persist pronouns");
    }
  }

  async function deliverOutreach(): Promise<void> {
    await deliverPendingOutreach(bot, rest, translator);
    await chats.idle();
  }

  return {
    bot,
    chats,
    user,
    rest,
    settings,
    translator,
    telegramId,
    onboard,
    deliverOutreach,
  };
}

/** Exhaust Free Trial Quota with short Practice Turns (UX paywall probe). */
export async function exhaustFreeTrial(journey: LearnerJourney): Promise<void> {
  const userId = await journey.rest.telegramServiceUpsert(journey.telegramId, {
    username: `e2e_${journey.telegramId}`,
    firstName: "E2E Learner",
  });
  const prefs = await journey.settings.get(userId);
  if (prefs.pronouns === null) await journey.onboard();
  for (let i = 0; i < 12; i += 1) {
    await journey.user.sendText(`Pozdravljeni ${i}`);
    await journey.chats.idle();
  }
}

export function adminHeaders(): HeadersInit {
  const token =
    process.env.ADMIN_REST_API_TOKEN ??
    process.env.REST_API_TOKEN ??
    process.env.SLOVELY_REST_API_TOKEN;
  if (!token) {
    throw new Error("ADMIN_REST_API_TOKEN or REST_API_TOKEN is required for admin E2E actions");
  }
  return { authorization: `Bearer ${token}`, "content-type": "application/json" };
}
