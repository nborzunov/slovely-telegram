import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

const localesDir = join(dirname(fileURLToPath(import.meta.url)), "../../locales");

function loadLocale(name: string): Record<string, string> {
  return JSON.parse(readFileSync(join(localesDir, `${name}.json`), "utf8")) as Record<
    string,
    string
  >;
}

describe("Telegram locales", () => {
  it("keeps en, sl, and ru keys in sync without dead topics", () => {
    const en = loadLocale("en");
    const sl = loadLocale("sl");
    const ru = loadLocale("ru");
    const enKeys = Object.keys(en).sort();
    expect(Object.keys(sl).sort()).toEqual(enKeys);
    expect(Object.keys(ru).sort()).toEqual(enKeys);
    for (const dead of ["topics.official", "topics.social", "topics.studies", "topics.hobbies"]) {
      expect(enKeys).not.toContain(dead);
    }
    expect(en["commands.start"]).toBe("Welcome and setup");
    expect(en["commands.how"]).toBe("Ask how to say something in Slovenian");
    expect(en["commands.new"]).toBe("Fresh conversation and choose a topic");
    expect(en["commands.settings"]).toBe("Language, level, pronouns, advanced");
    expect(en["commands.help"]).toBe("Show this command list");
    expect(en["settings.new_conversation"]).toBe("New conversation");
    expect(en["phrase.more_like_this"]).toBe("👍 More like this");
    expect(en["phrase.not_for_me"]).toBe("👎 Not for me");
    expect(enKeys).not.toContain("commands.level");
    expect(enKeys).not.toContain("commands.topics");
    expect(en["help.text"]).toContain("/new");
    expect(en["help.text"]).toContain("/how");
    expect(en["help.text"]).not.toContain("/reset");
    expect(sl["commands.new"]).not.toBe(en["commands.new"]);
    expect(ru["commands.new"]).not.toBe(en["commands.new"]);
  });
});
