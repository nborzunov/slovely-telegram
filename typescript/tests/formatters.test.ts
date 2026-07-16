import { describe, expect, it } from "vitest";

import { escapeHtml, formatUserMessage, highlightMistakes } from "../src/formatters.js";

describe("formatters", () => {
  it("escapes Telegram HTML", () => {
    expect(escapeHtml("<b>&")).toBe("&lt;b&gt;&amp;");
  });

  it("highlights non-overlapping mistakes", () => {
    expect(
      highlightMistakes("Jaz sem dobro", [
        {
          span: "dobro",
          fix: "dober",
          type: "agreement",
          explanation: "gender",
          severity: "critical",
        },
      ]),
    ).toBe("Jaz sem <s>dobro</s> <b>dober</b>");
  });

  it("formats correction details", () => {
    const result = formatUserMessage(
      "Jaz dobro",
      {
        original: "Jaz dobro",
        corrected: "Jaz sem dober",
        mistakes: [
          {
            span: "dobro",
            fix: "dober",
            type: "agreement",
            explanation: "gender",
            severity: "minor",
          },
        ],
      },
      "Mistakes",
    );
    expect(result.html).toBe(true);
    expect(result.text).toContain("<b>Mistakes</b>");
  });

  it("labels voice transcription and confirms a correct message in the same message", () => {
    const result = formatUserMessage("Danes je lepo.", null, "Mistakes", {
      source: "voice",
      transcriptionLabel: "Transcription",
      wellDoneLabel: "Well done! Your message is correct.",
    });
    expect(result).toEqual({
      html: true,
      text: "📝 <b>Transcription</b>\n\n<blockquote>Danes je lepo.</blockquote>\n\n✅ <b>Well done! Your message is correct.</b>",
    });
  });

  it("labels corrected text instead of rendering an unexplained echo", () => {
    const result = formatUserMessage(
      "Jaz gre.",
      {
        original: "Jaz gre.",
        corrected: "Jaz grem.",
        mistakes: [
          {
            span: "gre",
            fix: "grem",
            type: "grammar",
            explanation: "First person",
            severity: "critical",
          },
        ],
      },
      "Mistakes",
      { correctionLabel: "Correction" },
    );
    expect(result.text).toMatch(/^✍️ <b>Correction<\/b>/);
    expect(result.text).toContain("<blockquote>");
  });

  it("never presents a failed correctness check as well done", () => {
    const result = formatUserMessage("Danes lepo.", null, "Mistakes", {
      correctionAvailable: false,
      correctionUnavailableLabel: "Correction unavailable",
    });
    expect(result.text).toContain("Correction unavailable");
    expect(result.text).not.toContain("Well done");
  });
});
