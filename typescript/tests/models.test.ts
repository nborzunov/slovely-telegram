import { describe, expect, it } from "vitest";

import { defaultCorrectionMode, voiceSpeedValue } from "../src/constants.js";
import { userSettingsSchema } from "../src/models.js";

describe("Telegram domain models", () => {
  it("applies settings defaults at the REST boundary", () => {
    const settings = userSettingsSchema.parse({ user_id: 42 });
    expect(settings.level).toBe("intermediate");
    expect(settings.reply_mode).toBe("voice");
  });

  it("keeps level correction defaults and voice multipliers", () => {
    expect(defaultCorrectionMode("beginner")).toBe("comprehensive");
    expect(defaultCorrectionMode("advanced")).toBe("critical");
    expect(voiceSpeedValue("slow")).toBe(0.9);
    expect(voiceSpeedValue("normal")).toBe(1);
    expect(voiceSpeedValue("fast")).toBe(1.1);
  });
});
