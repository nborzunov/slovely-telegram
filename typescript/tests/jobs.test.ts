import { describe, expect, it, vi } from "vitest";

import {
  broadcastDailyPhrases,
  formatDailyPhrase,
  runPhraseBroadcastJob,
} from "../src/jobs.js";

describe("scheduled jobs", () => {
  it("formats the locked compact Daily Phrase template", () => {
    expect(
      formatDailyPhrase({
        phrase_text: "Kako si?",
        translation: "How are you?",
        examples: ["Kako si danes? (How are you today?)", "extra ignored"],
        ui_lang: "en",
      }),
    ).toBe(
      "🌟 <b>Daily Phrase</b> 🌟\n\n<i>Kako si?</i>\n\n🇬🇧 How are you?\n\n<b>Example:</b>\n🔹 <b>Kako si danes?</b>\n<blockquote><i>How are you today?</i></blockquote>\n\n💡 <i>Tip: Try using this phrase in your chat today.</i>",
    );
  });

  it("prefers the shared card_html from REST", () => {
    expect(
      formatDailyPhrase({
        card_html: "🌟 <b>Daily Phrase</b> 🌟\n\n<i>Se mi zdi.</i>",
        phrase_text: "ignored",
      }),
    ).toBe("🌟 <b>Daily Phrase</b> 🌟\n\n<i>Se mi zdi.</i>");
  });

  it("delivers pending per-learner phrases with quiet feedback buttons", async () => {
    const sendMessage = vi.fn().mockResolvedValue({});
    const markDailyPhraseDelivered = vi.fn().mockResolvedValue(undefined);
    const rest = {
      getPendingDailyPhrases: vi.fn().mockResolvedValue([
        {
          id: 7,
          telegram_id: 99,
          phrase_text: "Kako si?",
          translation: "How are you?",
          examples: ["Kako si danes? (How are you today?)"],
          ui_lang: "en",
          card_html:
            "🌟 <b>Daily Phrase</b> 🌟\n\n<i>Kako si?</i>\n\n🇬🇧 How are you?\n\n<b>Example:</b>\n🔹 <b>Kako si danes?</b>\n<blockquote><i>How are you today?</i></blockquote>\n\n💡 <i>Tip: Try using this phrase in your chat today.</i>",
        },
      ]),
      markDailyPhraseDelivered,
    } as never;
    await broadcastDailyPhrases({ api: { sendMessage } } as never, rest, {
      t: (_language: string, key: string) =>
        (
          ({
            "phrase.more_like_this": "More like this",
            "phrase.not_for_me": "Not for me",
          }) as Record<string, string>
        )[key] ?? key,
    } as never);
    const call = sendMessage.mock.calls[0] as unknown[] | undefined;
    expect(call?.[0]).toBe(99);
    expect(call?.[1]).toContain("<b>Daily Phrase</b>");
    expect(call?.[2]).toEqual({
      parse_mode: "HTML",
      reply_markup: {
        inline_keyboard: [
          [
            { text: "More like this", callback_data: "phrase_feedback:7:more_like_this" },
            { text: "Not for me", callback_data: "phrase_feedback:7:not_for_me" },
          ],
        ],
      },
      disable_notification: false,
    });
    expect(markDailyPhraseDelivered).toHaveBeenCalledWith(7);
  });

  it("delivers lifecycle bubbles with at most one audible notification", async () => {
    const sendMessage = vi.fn().mockResolvedValue({});
    const markDailyPhraseDelivered = vi.fn().mockResolvedValue(undefined);
    const rest = {
      getPendingDailyPhrases: vi.fn().mockResolvedValue([
        {
          id: 8,
          telegram_id: 99,
          bubbles: [
            { kind: "phrase", text: "<b>Daily Phrase</b>", notify: false, modality: "text" },
            { kind: "prompt", text: "Bi nadaljevala?", notify: true, modality: "text" },
          ],
        },
      ]),
      markDailyPhraseDelivered,
    } as never;
    await broadcastDailyPhrases({ api: { sendMessage } } as never, rest, {
      t: (_language: string, key: string) =>
        (
          ({
            "phrase.more_like_this": "More like this",
            "phrase.not_for_me": "Not for me",
          }) as Record<string, string>
        )[key] ?? key,
    } as never);
    expect(sendMessage).toHaveBeenCalledTimes(2);
    expect(sendMessage.mock.calls[0]?.[2]).toEqual({
      parse_mode: "HTML",
      disable_notification: true,
    });
    expect(sendMessage.mock.calls[1]?.[2]).toEqual({
      parse_mode: "HTML",
      disable_notification: false,
    });
    expect(markDailyPhraseDelivered).toHaveBeenCalledWith(8);
  });

  it("does not crash when REST is temporarily unavailable", async () => {
    const error = new Error("connect ECONNREFUSED");
    const rest = { getPendingDailyPhrases: vi.fn().mockRejectedValue(error) } as never;
    const stderr = vi.spyOn(process.stderr, "write").mockImplementation(() => true);

    await expect(runPhraseBroadcastJob({} as never, rest, { t: () => "" } as never)).resolves.toBeUndefined();
    expect(stderr).toHaveBeenCalledWith(
      expect.stringContaining("Daily Phrase delivery job failed"),
    );

    stderr.mockRestore();
  });
});
