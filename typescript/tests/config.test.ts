import { describe, expect, it } from "vitest";

import { loadConfig } from "../src/config.js";

const base = {
  TELEGRAM_BOT_TOKEN: "telegram-token",
  CHATTY_REST_API_TOKEN: "rest-token",
};

describe("loadConfig", () => {
  it("loads polling defaults", () => {
    const config = loadConfig(base);
    expect(config.mode).toBe("polling");
    expect(config.restUrl).toBe("http://localhost:8080");
    expect(config.webhookPath).toBe("/webhook");
  });

  it("requires a webhook URL in webhook mode", () => {
    expect(() => loadConfig({ ...base, TELEGRAM_MODE: "webhook" })).toThrow("WEBHOOK_URL");
  });

  it("normalizes Railway internal URLs", () => {
    const config = loadConfig({ ...base, CHATTY_REST_URL: "chatty-rest.railway.internal" });
    expect(config.restUrl).toBe("http://chatty-rest.railway.internal:8080");
  });

  it("rejects localhost on Railway", () => {
    expect(() => loadConfig({ ...base, RAILWAY_ENVIRONMENT: "production" })).toThrow(
      "CHATTY_REST_URL",
    );
  });
});
