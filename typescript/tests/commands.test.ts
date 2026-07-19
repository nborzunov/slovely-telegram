import { describe, expect, it, vi } from "vitest";

import {
  botCommandMenu,
  syncBotCommandMenus,
  VISIBLE_BOT_COMMANDS,
} from "../src/commands.js";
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

  it("clears stale language-scoped menus then publishes default and localized lists", async () => {
    const deleteMyCommands = vi.fn().mockResolvedValue(true);
    const setMyCommands = vi.fn().mockResolvedValue(true);
    const translator = {
      t: (language: string, key: string) => `${language}:${key}`,
    } as unknown as Translator;

    await syncBotCommandMenus(
      { api: { deleteMyCommands, setMyCommands } } as never,
      translator,
    );

    // 2 scopes × (1 default delete + 3 language deletes) = 8 deletes
    expect(deleteMyCommands).toHaveBeenCalledTimes(8);
    // 2 scopes × (1 default set + 3 language sets) = 8 sets
    expect(setMyCommands).toHaveBeenCalledTimes(8);
    expect(setMyCommands.mock.calls[0]?.[0]).toEqual(
      expect.arrayContaining([expect.objectContaining({ command: "how" })]),
    );
    expect(setMyCommands.mock.calls.some((call) => call[1]?.scope?.type === "all_private_chats")).toBe(
      true,
    );
  });
});
