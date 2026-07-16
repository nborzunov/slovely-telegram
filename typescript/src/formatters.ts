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

export function formatUserMessage(
  text: string,
  correction: CorrectionResult | null,
  mistakesLabel: string,
  options: {
    source?: "text" | "voice";
    transcriptionLabel?: string;
    correctionLabel?: string;
    wellDoneLabel?: string;
    correctionUnavailableLabel?: string;
    correctionAvailable?: boolean;
  } = {},
): { text: string; html: boolean } {
  const source = options.source ?? "text";
  const heading =
    source === "voice"
      ? (options.transcriptionLabel ?? "Transcription")
      : (options.correctionLabel ?? "Correction");
  if (!correction && options.correctionAvailable === false)
    return {
      text: [
        `📝 <b>${escapeHtml(heading)}</b>`,
        "",
        `<blockquote>${escapeHtml(text)}</blockquote>`,
        "",
        `⚠️ <i>${escapeHtml(options.correctionUnavailableLabel ?? "Correction unavailable")}</i>`,
      ].join("\n"),
      html: true,
    };
  if (!correction || correction.mistakes.length === 0)
    return {
      text: [
        `📝 <b>${escapeHtml(heading)}</b>`,
        "",
        `<blockquote>${escapeHtml(text)}</blockquote>`,
        "",
        `✅ <b>${escapeHtml(options.wellDoneLabel ?? "Well done!")}</b>`,
      ].join("\n"),
      html: true,
    };
  const details = correction.mistakes.map(
    (mistake) =>
      `🔹 <s>${escapeHtml(mistake.span)}</s> → <b>${escapeHtml(mistake.fix)}</b>\n<blockquote><i>${escapeHtml(mistake.explanation)}</i></blockquote>`,
  );
  return {
    text: [
      `✍️ <b>${escapeHtml(heading)}</b>`,
      "",
      `<blockquote>${highlightMistakes(correction.original, correction.mistakes)}</blockquote>`,
      "",
      `<b>${escapeHtml(mistakesLabel)}</b>`,
      ...details,
    ].join("\n"),
    html: true,
  };
}
