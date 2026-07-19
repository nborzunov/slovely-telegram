import type { CorrectionResult, Mistake } from "./models.js";

export function escapeHtml(text: string): string {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

function mistakePositions(original: string, mistakes: Mistake[]): Array<[number, number, Mistake]> {
  const used: Array<[number, number]> = [];
  const positions: Array<[number, number, Mistake]> = [];
  for (const mistake of mistakes) {
    let cursor = 0;
    while (cursor <= original.length - mistake.span.length) {
      const start = original.indexOf(mistake.span, cursor);
      if (start < 0) break;
      const end = start + mistake.span.length;
      if (!used.some(([usedStart, usedEnd]) => !(end <= usedStart || start >= usedEnd))) {
        used.push([start, end]);
        positions.push([start, end, mistake]);
        break;
      }
      cursor = start + 1;
    }
  }
  return positions.sort(([a], [b]) => a - b);
}

export function highlightMistakes(original: string, mistakes: Mistake[]): string {
  const positions = mistakePositions(original, mistakes);
  if (positions.length === 0) return escapeHtml(original);
  let cursor = 0;
  const parts: string[] = [];
  for (const [start, end, mistake] of positions) {
    parts.push(escapeHtml(original.slice(cursor, start)));
    parts.push(
      `<s>${escapeHtml(original.slice(start, end))}</s> <b>${escapeHtml(mistake.fix)}</b>`,
    );
    cursor = end;
  }
  parts.push(escapeHtml(original.slice(cursor)));
  return parts.join("");
}

export type CorrectionDisplay = "card" | "none" | "transcription" | "unavailable";

export function formatUserMessage(
  text: string,
  correction: CorrectionResult | null,
  mistakesLabel: string,
  options: {
    source?: "text" | "voice";
    transcriptionLabel?: string;
    correctionLabel?: string;
    fluencyTipLabel?: string;
    repeatNudgeLabel?: string;
    wellDoneLabel?: string;
    correctionUnavailableLabel?: string;
    correctionDisplay?: CorrectionDisplay;
    showRepeatTip?: boolean;
  } = {},
): { text: string; html: boolean } | null {
  const source = options.source ?? "text";
  const display =
    options.correctionDisplay ??
    (correction ? "card" : "card");

  if (display === "none") return null;

  const heading =
    source === "voice" || display === "transcription"
      ? (options.transcriptionLabel ?? "Transcription")
      : (options.correctionLabel ?? "Correction");

  if (display === "unavailable") {
    return {
      text: `⚠️ <i>${escapeHtml(options.correctionUnavailableLabel ?? "Correction unavailable this time.")}</i>`,
      html: true,
    };
  }

  if (display === "transcription") {
    return {
      text: [
        `📝 <b>${escapeHtml(heading)}</b>`,
        "",
        `<blockquote>${escapeHtml(text)}</blockquote>`,
      ].join("\n"),
      html: true,
    };
  }

  const mistakes = correction?.mistakes ?? [];
  const fluencyTip = correction?.fluency_tip ?? null;
  const hasMistakes = mistakes.length > 0;
  const hasFluencyTip = fluencyTip !== null;
  if (!hasMistakes && !hasFluencyTip) {
    return {
      text: [
        `📝 <b>${escapeHtml(heading)}</b>`,
        "",
        `<blockquote>${escapeHtml(text)}</blockquote>`,
        "",
        `✅ <b>${escapeHtml(options.wellDoneLabel ?? "Your message looks correct.")}</b>`,
      ].join("\n"),
      html: true,
    };
  }

  const details = hasMistakes
    ? [
        `<b>${escapeHtml(mistakesLabel)}</b>`,
        ...mistakes.map((mistake) => {
          const swap = `🔹 <s>${escapeHtml(mistake.span)}</s> → <b>${escapeHtml(mistake.fix)}</b>`;
          if (!mistake.explanation.trim()) return swap;
          return `${swap}\n<blockquote><i>${escapeHtml(mistake.explanation)}</i></blockquote>`;
        }),
      ]
    : [];
  const fluencyDetails = fluencyTip
    ? [
        `<b>${escapeHtml(options.fluencyTipLabel ?? "Fluency tip")}</b>`,
        (() => {
          const swap = `🔹 ${escapeHtml(fluencyTip.span)} → <b>${escapeHtml(fluencyTip.suggestion)}</b>`;
          if (!fluencyTip.explanation.trim()) return swap;
          return `${swap}\n<blockquote><i>${escapeHtml(fluencyTip.explanation)}</i></blockquote>`;
        })(),
        ...(fluencyTip.pattern
          ? [`<blockquote><i>${escapeHtml(fluencyTip.pattern)}</i></blockquote>`]
          : []),
      ]
    : [];
  const body = hasMistakes
    ? highlightMistakes(correction?.original ?? text, mistakes)
    : escapeHtml(correction?.original ?? text);
  const showRepeatTip = options.showRepeatTip ?? correction?.show_repeat_tip ?? false;
  const repeatNudge =
    showRepeatTip && options.repeatNudgeLabel
      ? [`<i>${escapeHtml(options.repeatNudgeLabel)}</i>`]
      : [];
  return {
    text: [
      `✍️ <b>${escapeHtml(heading)}</b>`,
      "",
      `<blockquote>${body}</blockquote>`,
      "",
      ...details,
      ...(details.length > 0 && fluencyDetails.length > 0 ? [""] : []),
      ...fluencyDetails,
      ...(repeatNudge.length > 0 ? ["", ...repeatNudge] : []),
    ].join("\n"),
    html: true,
  };
}
