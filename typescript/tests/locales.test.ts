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
    expect(en["commands.new"]).toBe("New conversation");
    expect(en["settings.new_conversation"]).toBe("New conversation");
    expect(en["help.text"]).toContain("/new");
    expect(en["help.text"]).not.toContain("/reset");
    expect(sl["commands.new"]).not.toBe(en["commands.new"]);
    expect(ru["commands.new"]).not.toBe(en["commands.new"]);
  });
});
