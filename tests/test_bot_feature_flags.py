from __future__ import annotations

import json
from unittest.mock import AsyncMock, MagicMock

import pytest

from chatty_telegram.bot.handlers import BotHandlers
from chatty_telegram.client.rest import AccessInfo, FeatureDecision, RestApiError
from chatty_telegram.i18n.translator import Translator
from chatty_telegram.models import UserSettings


@pytest.fixture
def translator(tmp_path) -> Translator:
    locales = tmp_path / "locales"
    locales.mkdir()
    (locales / "en.json").write_text(
        json.dumps(
            {
                "onboarding.intro.title": "Welcome",
                "onboarding.intro.body": "Intro",
                "onboarding.choose_language": "Choose language",
                "help.text": "Classic help",
                "help.v2.guided_tip": "Guided tip",
                "feature.unavailable": "Unavailable",
                "levels.choose": "Choose level",
                "language.en": "English",
                "language.ru": "Russian",
                "start.back": "Back",
            }
        ),
        encoding="utf-8",
    )
    return Translator(locales)


def _update() -> MagicMock:
    update = MagicMock()
    update.effective_user.id = 99
    update.effective_user.username = "nina"
    update.effective_user.first_name = "Nina"
    update.message.reply_text = AsyncMock()
    return update


def _handlers(translator: Translator, rest: MagicMock) -> BotHandlers:
    settings = MagicMock()
    settings.get_settings = AsyncMock(
        return_value=UserSettings(user_id=99, ui_lang="en", pronouns="they")
    )
    return BotHandlers(rest, settings, translator)


@pytest.mark.asyncio
async def test_help_command_uses_feature_decision_and_records_visible_exposure(
    translator: Translator,
) -> None:
    rest = MagicMock()
    rest.telegram_service_upsert = AsyncMock(return_value=99)
    rest.check_access = AsyncMock(return_value=AccessInfo(allowed=True))
    rest.evaluate_feature = AsyncMock(
        return_value=FeatureDecision(
            feature_key="help-copy-v2",
            enabled=True,
            variant_key="guided",
            reason="rollout",
        )
    )
    rest.record_feature_exposure = AsyncMock()
    events: list[str] = []

    async def reply_text(text: str, **_: object) -> None:
        events.append(f"reply:{text}")

    async def record_exposure(*_: object, **__: object) -> None:
        events.append("exposure")

    update = _update()
    update.message.reply_text.side_effect = reply_text
    rest.record_feature_exposure.side_effect = record_exposure

    await _handlers(translator, rest).help_command(update, MagicMock())

    update.message.reply_text.assert_awaited_once_with("Classic help\n\nGuided tip")
    rest.record_feature_exposure.assert_awaited_once_with(
        99,
        "help-copy-v2",
        surface="bot.help",
        metadata={"variant": "guided"},
    )
    assert events == ["reply:Classic help\n\nGuided tip", "exposure"]


@pytest.mark.asyncio
async def test_help_command_falls_back_without_exposure_when_feature_eval_fails(
    translator: Translator,
) -> None:
    rest = MagicMock()
    rest.telegram_service_upsert = AsyncMock(return_value=99)
    rest.check_access = AsyncMock(return_value=AccessInfo(allowed=True))
    rest.evaluate_feature = AsyncMock(side_effect=RestApiError(503, "down"))
    rest.record_feature_exposure = AsyncMock()
    update = _update()

    await _handlers(translator, rest).help_command(update, MagicMock())

    update.message.reply_text.assert_awaited_once_with("Classic help")
    rest.record_feature_exposure.assert_not_awaited()


@pytest.mark.asyncio
async def test_disabled_command_flag_blocks_level_command(
    translator: Translator,
) -> None:
    rest = MagicMock()
    rest.telegram_service_upsert = AsyncMock(return_value=99)
    rest.check_access = AsyncMock(return_value=AccessInfo(allowed=True))
    rest.evaluate_feature = AsyncMock(
        return_value=FeatureDecision(
            feature_key="command-level-settings",
            enabled=False,
            reason="disabled",
        )
    )
    rest.record_feature_exposure = AsyncMock()
    update = _update()

    await _handlers(translator, rest).level_command(update, MagicMock())

    update.message.reply_text.assert_awaited_once_with("Unavailable")
    rest.record_feature_exposure.assert_not_awaited()


@pytest.mark.asyncio
async def test_disabled_russian_language_flag_hides_russian_onboarding(
    translator: Translator,
) -> None:
    rest = MagicMock()
    rest.telegram_service_upsert = AsyncMock(return_value=99)
    rest.check_access = AsyncMock(return_value=AccessInfo(allowed=True))
    rest.evaluate_feature = AsyncMock(
        return_value=FeatureDecision(
            feature_key="language-ru",
            enabled=False,
            reason="disabled",
        )
    )
    rest.create_analytics_event = AsyncMock(return_value=1)
    update = _update()
    settings = MagicMock()
    settings.get_settings = AsyncMock(
        return_value=UserSettings(user_id=99, ui_lang="en", pronouns=None)
    )

    await BotHandlers(rest, settings, translator).start(update, MagicMock())

    kwargs = update.message.reply_text.await_args.kwargs
    labels = [
        button.text
        for row in kwargs["reply_markup"].inline_keyboard
        for button in row
    ]
    assert labels == ["English"]
