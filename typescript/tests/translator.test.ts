import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { Translator } from "../src/translator.js";

const directories: string[] = [];
afterEach(() =>
  directories.splice(0).forEach((directory) => rmSync(directory, { recursive: true })),
);

describe("Translator", () => {
  it("loads locales, interpolates, and falls back to English", () => {
    const directory = mkdtempSync(join(tmpdir(), "slovely-locales-"));
    directories.push(directory);
    writeFileSync(join(directory, "en.json"), JSON.stringify({ hello: "Hello {name}" }));
    writeFileSync(join(directory, "ru.json"), JSON.stringify({}));
    const translator = new Translator(directory);
    expect(translator.availableLocales()).toEqual(["en", "ru"]);
    expect(translator.t("ru", "hello", { name: "Nina" })).toBe("Hello Nina");
  });
});
