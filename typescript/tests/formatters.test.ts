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

  it("formats mistakes, fluency tip, and repeat nudge", () => {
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
        fluency_tip: {
          span: "Jaz dobro",
          suggestion: "Jaz sem dobro",
          explanation: "Adding the verb makes it sound more natural.",
          pattern: "subject + sem + adverb",
        },
      },
      "Mistakes",
      {
        fluencyTipLabel: "Fluency tip",
        repeatNudgeLabel: "Try again or continue.",
      },
    );
    expect(result.html).toBe(true);
    expect(result.text).toContain("<b>Mistakes</b>");
    expect(result.text).toContain("<b>Fluency tip</b>");
    expect(result.text).toContain("🔹 Jaz dobro → <b>Jaz sem dobro</b>");
    expect(result.text).not.toContain("<s>Jaz dobro</s>");
    expect(result.text).toContain("Try again or continue.");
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

  it("formats fluency-only feedback without mistakes or well-done copy", () => {
    const result = formatUserMessage(
      "Jaz sem tukaj",
      {
        original: "Jaz sem tukaj",
        corrected: "Tukaj sem",
        mistakes: [],
        fluency_tip: {
          span: "Jaz sem tukaj",
          suggestion: "Tukaj sem",
          explanation: "This word order sounds more natural in conversation.",
        },
      },
      "Mistakes",
      { fluencyTipLabel: "Fluency tip", repeatNudgeLabel: "Try again or continue." },
    );
    expect(result.text).toContain("<b>Fluency tip</b>");
    expect(result.text).toContain("Try again or continue.");
    expect(result.text).not.toContain("<b>Mistakes</b>");
    expect(result.text).not.toContain("Well done");
  });

  it("escapes HTML in fluency tips", () => {
    const result = formatUserMessage(
      "To je ok",
      {
        original: "To je ok",
        corrected: "To je v redu",
        mistakes: [],
        fluency_tip: {
          span: "<ok>",
          suggestion: "<v redu>",
          explanation: "Use <v redu> & keep it natural.",
          pattern: "<phrase>",
        },
      },
      "Mistakes",
      { fluencyTipLabel: "Fluency tip" },
    );
    expect(result.text).toContain("&lt;ok&gt;");
    expect(result.text).toContain("&lt;v redu&gt;");
    expect(result.text).toContain("&lt;phrase&gt;");
    expect(result.text).toContain("&amp;");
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

  it("does not show a repeat nudge when nothing needs fixing", () => {
    const result = formatUserMessage("Danes je lepo.", null, "Mistakes", {
      wellDoneLabel: "Well done!",
      repeatNudgeLabel: "Try again or continue.",
    });
    expect(result.text).toContain("Well done!");
    expect(result.text).not.toContain("Try again or continue.");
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
