from __future__ import annotations

import html

from chatty_telegram.i18n.translator import Translator
from chatty_telegram.models import CorrectionResult, Mistake, UserSettings


def escape_html(text: str) -> str:
    return html.escape(text, quote=False)


def level_label(translator: Translator, lang: str, level: str) -> str:
    return translator.t(lang, f"levels.{level}")


def topic_label(translator: Translator, lang: str, topic: str) -> str:
    return translator.t(lang, f"topics.{topic}")


def corrections_label(translator: Translator, lang: str, mode: str) -> str:
    key = "corrections.comprehensive" if mode == "comprehensive" else "corrections.critical"
    return translator.t(lang, key)


def reply_mode_label(translator: Translator, lang: str, mode: str) -> str:
    return translator.t(lang, f"reply_mode.{mode}")


def voice_speed_label(translator: Translator, lang: str, speed: str) -> str:
    return translator.t(lang, f"voice_speed.{speed}")


def pronouns_label(translator: Translator, lang: str, pronouns: str) -> str:
    return translator.t(lang, f"pronouns.{pronouns}")


def format_onboarding_intro(translator: Translator, settings: UserSettings) -> str:
    from chatty_telegram.constants import ONBOARDING_INTRO_LANG

    lang = ONBOARDING_INTRO_LANG
    title = translator.t(lang, "onboarding.intro.title")
    body = translator.t(lang, "onboarding.intro.body")
    language_prompt = translator.t(lang, "onboarding.choose_language")
    return f"{title}\n\n{body}\n\n{language_prompt}"


def format_ready(translator: Translator, settings: UserSettings) -> str:
    return translator.t(settings.ui_lang, "onboarding.ready")


def format_language_menu(translator: Translator, settings: UserSettings) -> str:
    lang = settings.ui_lang
    title = translator.t(lang, "language.title")
    your_language = translator.t(
        lang, "language.your_language", lang=translator.t(lang, f"language.{lang}")
    )
    if settings.explanations_in_your_language:
        explanations = translator.t(lang, "language.explanations_status_on")
    else:
        explanations = translator.t(lang, "language.explanations_status_off")
    return f"{title}\n\n{your_language}\n{explanations}"


def _mistake_positions(original: str, mistakes: list[Mistake]) -> list[tuple[int, int, Mistake]]:
    used_ranges: list[tuple[int, int]] = []
    positions: list[tuple[int, int, Mistake]] = []
    for mistake in mistakes:
        start = 0
        while start <= len(original) - len(mistake.span):
            idx = original.find(mistake.span, start)
            if idx == -1:
                break
            end = idx + len(mistake.span)
            overlaps = any(not (end <= used_start or idx >= used_end) for used_start, used_end in used_ranges)
            if not overlaps:
                positions.append((idx, end, mistake))
                used_ranges.append((idx, end))
                break
            start = idx + 1
    positions.sort(key=lambda item: item[0])
    return positions


def highlight_mistakes_in_text(original: str, mistakes: list[Mistake]) -> str:
    positions = _mistake_positions(original, mistakes)
    if not positions:
        return escape_html(original)

    parts: list[str] = []
    cursor = 0
    for start, end, mistake in positions:
        parts.append(escape_html(original[cursor:start]))
        parts.append(
            f"<s>{escape_html(original[start:end])}</s> <b>{escape_html(mistake.fix)}</b>"
        )
        cursor = end
    parts.append(escape_html(original[cursor:]))
    return "".join(parts)


def format_mistake_line(index: int, mistake: Mistake) -> str:
    return (
        f"{index}. <s>{escape_html(mistake.span)}</s> → "
        f"<b>{escape_html(mistake.fix)}</b>\n"
        f"   {escape_html(mistake.explanation)}"
    )


def format_user_message_block(
    translator: Translator,
    lang: str,
    user_text: str,
    correction: CorrectionResult | None,
) -> tuple[str, bool]:
    """Format the user's message for display. Returns (text, use_html)."""
    if correction and correction.mistakes:
        lines = [highlight_mistakes_in_text(correction.original, correction.mistakes)]
        lines.extend(
            [
                "",
                f"<b>{escape_html(translator.t(lang, 'correction.mistakes'))}</b>",
            ]
        )
        for index, mistake in enumerate(correction.mistakes, start=1):
            lines.append(format_mistake_line(index, mistake))
        return "\n".join(lines), True
    return user_text, False
