import { describe, expect, it, vi } from "vitest";

import {
  broadcastPhraseOfTheDay,
  formatPhraseOfTheDay,
  runPhraseBroadcastJob,
} from "../src/jobs.js";

describe("scheduled jobs", () => {
  it("preserves the Python phrase-of-the-day template", () => {
    expect(
      formatPhraseOfTheDay({
        phrase_text: "Kako si?",
        translation: "How are you?",
        examples: ["Kako si danes? (How are you today?)"],
      }),
    ).toBe(
      "🌟 <b>Phrase of the Day</b> 🌟\n\n<i>Kako si?</i>\n\n🇬🇧 How are you?\n\n<b>Examples:</b>\n🔹 <b>Kako si danes?</b>\n<blockquote><i>How are you today?</i></blockquote>\n\n💡 <i>Tip: Try using this phrase in your chat today to add it to your active vocabulary!</i>",
    );
  });

  it("renders the Slovenian phrase returned by the REST wire contract", () => {
    const message = formatPhraseOfTheDay({
      phrase_text: "Se mi zdi.",
      translation: "It seems to me / I think so.",
      examples: [],
    });

    expect(message).toContain("<i>Se mi zdi.</i>");
    expect(message).toContain("🇬🇧 It seems to me / I think so.");
  });

  it("broadcasts the restored HTML template with descriptive compatible buttons", async () => {
    const sendMessage = vi.fn().mockResolvedValue({});
    const markPhraseBroadcasted = vi.fn().mockResolvedValue(undefined);
    const rest = {
      getPendingPhraseBroadcast: vi.fn().mockResolvedValue({
        id: 7,
        phrase_text: "Kako si?",
        translation: "How are you?",
        examples: [],
      }),
      getAllTelegramIds: vi.fn().mockResolvedValue([99]),
      markPhraseBroadcasted,
    } as never;
    await broadcastPhraseOfTheDay({ api: { sendMessage } } as never, rest);
    const call = sendMessage.mock.calls[0] as unknown[] | undefined;
    expect(call?.[0]).toBe(99);
    expect(call?.[1]).toContain("<b>Phrase of the Day</b>");
    expect(call?.[2]).toEqual({
      parse_mode: "HTML",
      reply_markup: {
        inline_keyboard: [
          [
            { text: "👍 Useful", callback_data: "phrase_feedback:7:useful" },
            { text: "👎 Not useful", callback_data: "phrase_feedback:7:not_useful" },
          ],
        ],
      },
    });
    expect(markPhraseBroadcasted).toHaveBeenCalledWith(7);
  });

  it("does not crash when REST is temporarily unavailable", async () => {
    const error = new Error("connect ECONNREFUSED");
    const rest = { getPendingPhraseBroadcast: vi.fn().mockRejectedValue(error) } as never;
    const stderr = vi.spyOn(process.stderr, "write").mockImplementation(() => true);

    await expect(runPhraseBroadcastJob({} as never, rest)).resolves.toBeUndefined();
    expect(stderr).toHaveBeenCalledWith(expect.stringContaining("Phrase broadcast job failed"));

    stderr.mockRestore();
  });
});
