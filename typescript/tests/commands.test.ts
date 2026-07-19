import { describe, expect, it } from "vitest";

import { botCommandMenu, VISIBLE_BOT_COMMANDS } from "../src/commands.js";
import type { Translator } from "../src/translator.js";

describe("Telegram command menu", () => {
  it("exposes start, how, new, settings, and help", () => {
    expect([...VISIBLE_BOT_COMMANDS]).toEqual(["start", "how", "new", "settings", "help"]);
  });

  it("localizes visible command descriptions", () => {
    const translator = {
      t: (_language: string, key: string) =>
        (
          ({
            "commands.start": "Welcome",
            "commands.how": "How to say",
            "commands.new": "New conversation",
            "commands.settings": "Settings",
            "commands.help": "Help",
          }) as Record<string, string>
        )[key] ?? key,
    } as unknown as Translator;

    expect(botCommandMenu(translator, "en")).toEqual([
      { command: "start", description: "Welcome" },
      { command: "how", description: "How to say" },
      { command: "new", description: "New conversation" },
      { command: "settings", description: "Settings" },
      { command: "help", description: "Help" },
    ]);
  });
});
