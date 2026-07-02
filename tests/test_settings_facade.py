from __future__ import annotations

from unittest.mock import AsyncMock, MagicMock

import pytest

from chatty_telegram.constants import default_correction_mode_for_level
from chatty_telegram.i18n.translator import Translator
from chatty_telegram.models import UserSettings
from chatty_telegram.services.settings import SettingsFacade


@pytest.fixture
def settings_facade(tmp_path) -> SettingsFacade:
    rest = MagicMock()
    rest.get_settings = AsyncMock(
        return_value=UserSettings(user_id=1, level="beginner", corrections=None)
    )
    rest.patch_settings = AsyncMock(
        return_value=UserSettings(user_id=1, level="advanced", corrections=None)
    )
    locales = tmp_path / "locales"
    locales.mkdir()
    (locales / "en.json").write_text("{}", encoding="utf-8")
    translator = Translator(locales)
    return SettingsFacade(rest, translator)


@pytest.mark.asyncio
async def test_effective_correction_mode_uses_level_default(
    settings_facade: SettingsFacade,
) -> None:
    settings = await settings_facade.get_settings(1)
    assert settings_facade.effective_correction_mode(settings) == "comprehensive"


@pytest.mark.asyncio
async def test_set_level_validates_and_patches(settings_facade: SettingsFacade) -> None:
    updated = await settings_facade.set_level(1, "advanced")
    assert updated.level == "advanced"
    settings_facade._rest.patch_settings.assert_awaited()


def test_default_correction_mode_for_advanced() -> None:
    assert default_correction_mode_for_level("advanced") == "critical"
