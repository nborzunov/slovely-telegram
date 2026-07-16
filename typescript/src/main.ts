import { createServer } from "node:http";

import { webhookCallback } from "grammy";

import { createBot } from "./bot.js";
import { loadConfig } from "./config.js";

try {
  process.loadEnvFile(".env.defaults");
} catch (error) {
  if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
}
import { scheduleJobs } from "./jobs.js";
import { RestClient } from "./rest-client.js";
import { SettingsService } from "./settings-service.js";
import { Translator } from "./translator.js";

const config = loadConfig();
const restClient = new RestClient(config.restUrl, config.restApiToken);
const translator = new Translator(config.localesDir);
const settings = new SettingsService(restClient);
const bot = createBot(config.botToken, {
  rest: restClient,
  settings,
  translator,
  adminIds: config.adminTelegramIds,
});
const stopJobs = scheduleJobs(bot, restClient);

await bot.api.setMyCommands(
  [
    "start",
    "help",
    "level",
    "topics",
    "corrections",
    "pronouns",
    "reply_mode",
    "voice_speed",
    "language",
    "reset",
  ].map((command) => ({ command, description: translator.t("en", `commands.${command}`) })),
);

// webhookCallback marks the bot as webhook-managed and deliberately disables
// bot.start(). Only create it in webhook mode so polling can start normally.
const webhookHandler =
  config.mode === "webhook"
    ? webhookCallback(bot, "http", {
        ...(config.webhookSecret ? { secretToken: config.webhookSecret } : {}),
      })
    : undefined;
const healthServer = createServer((request, response) => {
  if (request.url === "/health" || request.url === "/ready") {
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify({ status: "ok", service: "chatty-telegram" }));
    return;
  }
  if (
    config.mode === "webhook" &&
    webhookHandler &&
    request.url === config.webhookPath &&
    request.method === "POST"
  ) {
    void webhookHandler(request, response);
    return;
  }
  response.writeHead(404, { "content-type": "application/json" });
  response.end(JSON.stringify({ detail: "Not found" }));
});

const stop = async (signal: string): Promise<void> => {
  stopJobs();
  healthServer.close();
  if (config.mode === "polling") await bot.stop();
  process.stderr.write(`chatty-telegram stopped (${signal})\n`);
};

process.once("SIGINT", () => void stop("SIGINT"));
process.once("SIGTERM", () => void stop("SIGTERM"));

healthServer.listen(config.webhookPort, config.webhookListenHost);
if (config.mode === "webhook") {
  await bot.init();
  await bot.api.setWebhook(`${config.webhookUrl ?? ""}${config.webhookPath}`, {
    ...(config.webhookSecret ? { secret_token: config.webhookSecret } : {}),
    drop_pending_updates: true,
  });
  process.stderr.write(`chatty-telegram webhook listening on ${config.webhookPath}\n`);
} else {
  await bot.api.deleteWebhook({ drop_pending_updates: true });
  await bot.start({ drop_pending_updates: true });
}
