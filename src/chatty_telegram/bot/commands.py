from __future__ import annotations

from telegram import BotCommand, BotCommandScopeChat

from chatty_telegram.constants import DEFAULT_UI_LANG
from chatty_telegram.i18n.translator import Translator

_CORE_COMMAND_NAMES: tuple[str, ...] = (
    "help",
    "level",
    "topics",
    "corrections",
    "pronouns",
    "reply_mode",
    "voice_speed",
    "language",
    "reset",
)


def _build_commands(
    translator: Translator, lang: str, *, include_start: bool
) -> list[BotCommand]:
    names = ("start", *_CORE_COMMAND_NAMES) if include_start else _CORE_COMMAND_NAMES
    return [
        BotCommand(name, translator.t(lang, f"commands.{name}")) for name in names
    ]


async def register_bot_commands(application, translator: Translator) -> None:
    await application.bot.set_my_commands(
        _build_commands(translator, DEFAULT_UI_LANG, include_start=True)
    )


async def set_user_commands(
    bot,
    chat_id: int,
    translator: Translator,
    lang: str,
    *,
    include_start: bool,
) -> None:
    await bot.set_my_commands(
        _build_commands(translator, lang, include_start=include_start),
        scope=BotCommandScopeChat(chat_id=chat_id),
    )
