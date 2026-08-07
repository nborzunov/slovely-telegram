import { readFileSync, readdirSync } from "node:fs";
import { extname, join, parse } from "node:path";

export class Translator {
  private readonly locales = new Map<string, Record<string, string>>();

  constructor(directory: string) {
    for (const filename of readdirSync(directory)) {
      if (extname(filename) !== ".json") continue;
      const value: unknown = JSON.parse(readFileSync(join(directory, filename), "utf8"));
      if (!value || typeof value !== "object" || Array.isArray(value)) continue;
      this.locales.set(parse(filename).name, value as Record<string, string>);
    }
  }

  availableLocales(): string[] {
    return [...this.locales.keys()].sort();
  }

  hasLocale(language: string): boolean {
    return this.locales.has(language);
  }

  t(language: string, key: string, parameters: Record<string, string> = {}): string {
    const fallback = this.locales.get("en") ?? {};
    let text = this.locales.get(language)?.[key] ?? fallback[key] ?? key;
    for (const [name, value] of Object.entries(parameters))
      text = text.replaceAll(`{${name}}`, value);
    return text;
  }
}
