import { describe, expect, it, vi } from "vitest";

import {
  deliverPendingOutreach,
  formatDailyPhrase,
  runOutreachDeliveryJob,
} from "../src/jobs.js";

const translator = {
  t: (_language: string, key: string) =>
    (
      ({
        "phrase.more_like_this": "👍 More like this",
        "phrase.not_for_me": "👎 Not for me",
        "paywall.subscribe_button": "Continue with Premium",
      }) as Record<string, string>
    )[key] ?? key,
} as never;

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
      "📅 <b>Daily Phrase</b>\n\n<i>Kako si?</i>\n\n🇬🇧 How are you?\n\n<b>Example:</b>\n🔹 <b>Kako si danes?</b>\n<blockquote><i>How are you today?</i></blockquote>\n\n💡 <i>Tip: Try using this phrase in your chat today.</i>",
    );
  });

  it("prefers the shared card_html from REST", () => {
    expect(
      formatDailyPhrase({
        card_html: "📅 <b>Daily Phrase</b>\n\n<i>Se mi zdi.</i>",
        phrase_text: "ignored",
      }),
    ).toBe("📅 <b>Daily Phrase</b>\n\n<i>Se mi zdi.</i>");
  });

  it("delivers pending Daily Phrase cards with quiet feedback buttons", async () => {
    const sendMessage = vi.fn().mockResolvedValue({});
    const markOutreachDelivered = vi.fn().mockResolvedValue(undefined);
    const rest = {
      getPendingOutreach: vi.fn().mockResolvedValue([
        {
          type: "daily_phrase",
          id: 7,
          telegram_id: 99,
          ui_lang: "en",
          card_html:
            "📅 <b>Daily Phrase</b>\n\n<i>Kako si?</i>\n\n🇬🇧 How are you?\n\n<b>Example:</b>\n🔹 <b>Kako si danes?</b>\n<blockquote><i>How are you today?</i></blockquote>\n\n💡 <i>Tip: Try using this phrase in your chat today.</i>",
        },
      ]),
      markOutreachDelivered,
    } as never;
    await deliverPendingOutreach({ api: { sendMessage } } as never, rest, translator);
    const call = sendMessage.mock.calls[0] as unknown[] | undefined;
    expect(call?.[0]).toBe(99);
    expect(call?.[1]).toContain("<b>Daily Phrase</b>");
    expect(call?.[2]).toEqual({
      parse_mode: "HTML",
      reply_markup: {
        inline_keyboard: [
          [
            { text: "👍 More like this", callback_data: "phrase_feedback:7:more_like_this" },
            { text: "👎 Not for me", callback_data: "phrase_feedback:7:not_for_me" },
          ],
        ],
      },
      disable_notification: false,
    });
    expect(markOutreachDelivered).toHaveBeenCalledWith(7, "daily_phrase");
  });

  it("delivers lifecycle bubbles with one audible notification and Premium Subscribe keyboard", async () => {
    const sendMessage = vi.fn().mockResolvedValue({});
    const markOutreachDelivered = vi.fn().mockResolvedValue(undefined);
    const rest = {
      getPendingOutreach: vi.fn().mockResolvedValue([
        {
          type: "lifecycle_package",
          id: 8,
          telegram_id: 99,
          ui_lang: "en",
          bubbles: [
            {
              kind: "phrase",
              text: "<b>Daily Phrase</b>",
              notify: false,
              modality: "text",
              phrase_id: 44,
            },
            { kind: "prompt", text: "Želiš malo vaditi?", notify: true, modality: "text" },
            {
              kind: "premium_card",
              text: "Continue with Premium",
              notify: false,
              modality: "text",
              checkout_url: "https://checkout.example/x",
            },
          ],
        },
      ]),
      markOutreachDelivered,
    } as never;
    await deliverPendingOutreach({ api: { sendMessage } } as never, rest, translator);
    expect(sendMessage).toHaveBeenCalledTimes(3);
    expect(sendMessage.mock.calls[0]?.[2]).toMatchObject({
      parse_mode: "HTML",
      disable_notification: true,
      reply_markup: {
        inline_keyboard: [
          [
            { text: "👍 More like this", callback_data: "phrase_feedback:44:more_like_this" },
            { text: "👎 Not for me", callback_data: "phrase_feedback:44:not_for_me" },
          ],
        ],
      },
    });
    expect(sendMessage.mock.calls[1]?.[2]).toEqual({
      parse_mode: "HTML",
      disable_notification: false,
    });
    expect(sendMessage.mock.calls[2]?.[2]).toMatchObject({
      parse_mode: "HTML",
      disable_notification: true,
      reply_markup: {
        inline_keyboard: [[{ text: "Continue with Premium", url: "https://checkout.example/x" }]],
      },
    });
    expect(markOutreachDelivered).toHaveBeenCalledWith(8, "lifecycle_package");
  });

  it("does not crash when REST is temporarily unavailable", async () => {
    const error = new Error("connect ECONNREFUSED");
    const rest = { getPendingOutreach: vi.fn().mockRejectedValue(error) } as never;
    const stderr = vi.spyOn(process.stderr, "write").mockImplementation(() => true);

    await expect(runOutreachDeliveryJob({} as never, rest, translator)).resolves.toBeUndefined();
    expect(stderr).toHaveBeenCalledWith(expect.stringContaining("Outreach delivery job failed"));

    stderr.mockRestore();
  });
});
