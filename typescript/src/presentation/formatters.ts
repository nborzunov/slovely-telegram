import type { CorrectionResult, MessageResponse, Mistake } from "../core/models.js";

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

export function getScoreBadge(score?: number): string {
  if (score === undefined) return "";
  const emoji = score >= 10 ? "🟢" : score >= 8 ? "🟡" : "🔴";
  return ` • ${score}/10 ${emoji}`;
}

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
    correctionDisplay?: MessageResponse["correction_display"];
    showRepeatTip?: boolean;
    showDetails?: boolean;
  } = {},
): { text: string; html: boolean } | null {
  const source = options.source ?? "text";
  const display = options.correctionDisplay ?? "card";
  const showDetails = options.showDetails ?? true;

  if (display === "none") return null;

  const scoreBadge = getScoreBadge(correction?.score);

  const heading =
    source === "voice" || display === "transcription"
      ? (options.transcriptionLabel ?? "Transcription")
      : (options.correctionLabel ?? "Correction");

  if (display === "unavailable") {
    // We can just omit it entirely as user requested or show a subtle tag.
    // The user said: "Replace intrusive warning text with a subtle tag at the end or hide it entirely".
    // I will return null so it's hidden entirely.
    return null;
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

  const headingHtml = `✍️ <b>${escapeHtml(heading)}</b>${scoreBadge}`;
  const cleanCorrectedHtml = `<blockquote>${escapeHtml(correction?.corrected ?? text)}</blockquote>`;
  const bodyWithInline = hasMistakes
    ? highlightMistakes(correction?.original ?? text, mistakes)
    : escapeHtml(correction?.original ?? text);
  const bodyWithInlineHtml = `<blockquote>${bodyWithInline}</blockquote>`;

  if (!showDetails) {
    if (!hasMistakes && !hasFluencyTip && source === "voice") {
      return { text: headingHtml, html: true };
    }
    return {
      text: [headingHtml, "", cleanCorrectedHtml].join("\n"),
      html: true,
    };
  }

  if (!hasMistakes && !hasFluencyTip) {
    return {
      text: [
        headingHtml,
        "",
        cleanCorrectedHtml,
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
          const swap = `💡 ${escapeHtml(fluencyTip.span)} → <b>${escapeHtml(fluencyTip.suggestion)}</b>`;
          if (!fluencyTip.explanation.trim()) return swap;
          return `${swap}\n<blockquote><i>${escapeHtml(fluencyTip.explanation)}</i></blockquote>`;
        })(),
      ]
    : [];
  
  const showRepeatTip = options.showRepeatTip ?? correction?.show_repeat_tip ?? false;
  const repeatNudge =
    showRepeatTip && options.repeatNudgeLabel
      ? [`<i>${escapeHtml(options.repeatNudgeLabel)}</i>`]
      : [];
  
  return {
    text: [
      headingHtml,
      "",
      bodyWithInlineHtml,
      "",
      ...details,
      ...(details.length > 0 && fluencyDetails.length > 0 ? [""] : []),
      ...fluencyDetails,
      ...(repeatNudge.length > 0 ? ["", ...repeatNudge] : []),
    ].join("\n"),
    html: true,
  };
}
