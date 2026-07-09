from __future__ import annotations

from telegram import InlineKeyboardButton, InlineKeyboardMarkup

from chatty_telegram.constants import (
    CORRECTION_MODES,
    LEVELS,
    PRONOUNS,
    REPLY_MODES,
    TOPICS,
    UI_LANGUAGES,
    VOICE_SPEEDS,
)
from chatty_telegram.i18n.translator import Translator
from chatty_telegram.models import UserSettings


def topic_keyboard(translator: Translator, lang: str) -> InlineKeyboardMarkup:
    buttons = [
        [
            InlineKeyboardButton(
                translator.t(lang, f"topics.{topic}"),
                callback_data=f"topic:{topic}",
            )
        ]
        for topic in TOPICS
    ]
    buttons.append(
        [
            InlineKeyboardButton(
                translator.t(lang, "topics.custom"),
                callback_data="topic_custom",
            )
        ]
    )
    return InlineKeyboardMarkup(buttons)


def change_topic_keyboard(translator: Translator, lang: str) -> InlineKeyboardMarkup:
    return InlineKeyboardMarkup(
        [
            [
                InlineKeyboardButton(
                    translator.t(lang, "reset.change_topic_button"),
                    callback_data="change_topic",
                )
            ]
        ]
    )


def onboarding_language_keyboard(translator: Translator) -> InlineKeyboardMarkup:
    return onboarding_language_keyboard_for(translator, UI_LANGUAGES)


def onboarding_language_keyboard_for(
    translator: Translator, languages: tuple[str, ...] | list[str]
) -> InlineKeyboardMarkup:
    buttons = [
        [
            InlineKeyboardButton(
                translator.t(value, f"language.{value}"),
                callback_data=f"onboarding_lang:{value}",
            )
        ]
        for value in languages
    ]
    return InlineKeyboardMarkup(buttons)


def language_keyboard(
    translator: Translator,
    settings: UserSettings,
    languages: tuple[str, ...] | list[str] = UI_LANGUAGES,
) -> InlineKeyboardMarkup:
    lang = settings.ui_lang
    rows = [
        [
            InlineKeyboardButton(
                translator.t(lang, f"language.{value}"),
                callback_data=f"ui_lang:{value}",
            )
            for value in languages
        ]
    ]
    if settings.explanations_in_your_language:
        toggle_label = translator.t(lang, "language.btn_explain_in_slovenian")
    else:
        toggle_label = translator.t(lang, "language.btn_explain_in_your_language")
    rows.append(
        [InlineKeyboardButton(toggle_label, callback_data="explanations:toggle")]
    )
    return InlineKeyboardMarkup(rows)


def level_keyboard(translator: Translator, lang: str) -> InlineKeyboardMarkup:
    rows = [
        [
            InlineKeyboardButton(
                translator.t(lang, f"levels.{level}"),
                callback_data=f"level:{level}",
            )
            for level in LEVELS[:2]
        ],
        [
            InlineKeyboardButton(
                translator.t(lang, f"levels.{level}"),
                callback_data=f"level:{level}",
            )
            for level in LEVELS[2:]
        ],
    ]
    return InlineKeyboardMarkup(rows)


def corrections_keyboard(translator: Translator, lang: str) -> InlineKeyboardMarkup:
    buttons = [
        [
            InlineKeyboardButton(
                translator.t(lang, f"corrections.{mode}"),
                callback_data=f"corrections:{mode}",
            )
            for mode in CORRECTION_MODES
        ]
    ]
    return InlineKeyboardMarkup(buttons)


def reply_mode_keyboard(translator: Translator, lang: str) -> InlineKeyboardMarkup:
    buttons = [
        [
            InlineKeyboardButton(
                translator.t(lang, f"reply_mode.{mode}"),
                callback_data=f"reply_mode:{mode}",
            )
            for mode in REPLY_MODES
        ]
    ]
    return InlineKeyboardMarkup(buttons)


def voice_speed_keyboard(translator: Translator, lang: str) -> InlineKeyboardMarkup:
    buttons = [
        [
            InlineKeyboardButton(
                translator.t(lang, f"voice_speed.{speed}"),
                callback_data=f"voice_speed:{speed}",
            )
            for speed in VOICE_SPEEDS
        ]
    ]
    return InlineKeyboardMarkup(buttons)


def pronouns_keyboard(translator: Translator, lang: str) -> InlineKeyboardMarkup:
    buttons = [
        [
            InlineKeyboardButton(
                translator.t(lang, f"pronouns.{value}"),
                callback_data=f"pronouns:{value}",
            )
            for value in PRONOUNS
        ]
    ]
    return InlineKeyboardMarkup(buttons)


def stt_report_keyboard(
    translator: Translator, lang: str, message_id: int
) -> InlineKeyboardMarkup:
    return InlineKeyboardMarkup(
        [
            [
                InlineKeyboardButton(
                    translator.t(lang, "stt.report"),
                    callback_data=f"stt_report:{message_id}",
                )
            ]
        ]
    )
