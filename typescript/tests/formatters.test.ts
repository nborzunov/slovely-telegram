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

  it("formats mistakes, fluency tip, and repeat nudge when guided", () => {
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
          pattern: "vocabulary.slang_replacement",
        },
        show_repeat_tip: true,
      },
      "Mistakes",
      {
        fluencyTipLabel: "Fluency tip",
        repeatNudgeLabel: "Try the corrected version, or just continue the conversation.",
        showRepeatTip: true,
      },
    );
    expect(result?.html).toBe(true);
    expect(result?.text).toContain("<b>Mistakes</b>");
    expect(result?.text).toContain("<b>Fluency tip</b>");
    expect(result?.text).toContain("Try the corrected version");
    expect(result?.text).not.toContain("vocabulary.slang_replacement");
  });

  it("omits blank explanations and repeat tips after guidance", () => {
    const result = formatUserMessage(
      "Grem v trgovina.",
      {
        original: "Grem v trgovina.",
        corrected: "Grem v trgovini.",
        mistakes: [
          {
            span: "trgovina",
            fix: "trgovini",
            type: "case",
            explanation: "",
            severity: "critical",
          },
        ],
        show_repeat_tip: false,
      },
      "Mistakes",
      { showRepeatTip: false, repeatNudgeLabel: "Try the corrected version" },
    );
    expect(result?.text).toContain("trgovini");
    expect(result?.text).not.toContain("Try the corrected version");
  });

  it("labels voice transcription with looks-correct guidance", () => {
    const result = formatUserMessage("Danes je lepo.", null, "Mistakes", {
      source: "voice",
      transcriptionLabel: "Transcription",
      wellDoneLabel: "Your message looks correct.",
      correctionDisplay: "card",
    });
    expect(result?.text).toContain("Your message looks correct.");
  });

  it("shows transcription only without a well-done status", () => {
    const result = formatUserMessage("Danes je lepo.", null, "Mistakes", {
      source: "voice",
      transcriptionLabel: "Transcription",
      correctionDisplay: "transcription",
    });
    expect(result?.text).toContain("Transcription");
    expect(result?.text).not.toContain("looks correct");
  });

  it("suppresses the correction bubble entirely", () => {
    expect(
      formatUserMessage("Danes je lepo.", null, "Mistakes", { correctionDisplay: "none" }),
    ).toBeNull();
  });

  it("shows a compact correction-unavailable notice without quoting the learner", () => {
    const result = formatUserMessage("Danes lepo.", null, "Mistakes", {
      correctionDisplay: "unavailable",
      correctionUnavailableLabel: "Correction unavailable this time.",
    });
    expect(result?.text).toBe("⚠️ <i>Correction unavailable this time.</i>");
    expect(result?.text).not.toContain("Danes lepo.");
  });
});
