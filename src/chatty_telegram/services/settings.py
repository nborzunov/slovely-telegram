from __future__ import annotations

from chatty_telegram.client.rest import RestClient
from chatty_telegram.constants import (
    CUSTOM_TOPIC_MAX_LENGTH,
    DEFAULT_TOPIC,
    PENDING_AWAITING_CUSTOM_TOPIC,
    default_correction_mode_for_level,
)
from chatty_telegram.i18n.translator import Translator
from chatty_telegram.models import (
    UserSettings,
    effective_explanation_lang,
    effective_topic_description,
    validate_correction_mode,
    validate_level,
    validate_pronouns,
    validate_reply_mode,
    validate_topic,
    validate_voice_speed,
)


class SettingsFacade:
    def __init__(self, rest: RestClient, translator: Translator) -> None:
        self._rest = rest
        self._translator = translator

    async def get_settings(self, user_id: int) -> UserSettings:
        return await self._rest.get_settings(user_id)

    def effective_correction_mode(self, settings: UserSettings) -> str:
        if settings.corrections:
            return settings.corrections
        return default_correction_mode_for_level(settings.level)

    def effective_explanation_lang(self, settings: UserSettings) -> str:
        return effective_explanation_lang(settings)

    def effective_topic_description(self, settings: UserSettings) -> str:
        return effective_topic_description(settings)

    async def set_level(self, user_id: int, level: str) -> UserSettings:
        validate_level(level)
        return await self._rest.patch_settings(user_id, level=level)

    async def set_topic(self, user_id: int, topic: str) -> UserSettings:
        validate_topic(topic)
        return await self._rest.patch_settings(
            user_id, topic=topic, session_topic_text=None, pending_action=None
        )

    async def set_custom_topic(self, user_id: int, text: str) -> UserSettings:
        cleaned = " ".join(text.split())[:CUSTOM_TOPIC_MAX_LENGTH].strip()
        if not cleaned:
            raise ValueError("empty_custom_topic")
        return await self._rest.patch_settings(user_id, custom_topic=cleaned)

    async def begin_custom_topic(self, user_id: int) -> UserSettings:
        return await self._rest.patch_settings(user_id, begin_custom_topic=True)

    async def set_corrections(self, user_id: int, mode: str) -> UserSettings:
        validate_correction_mode(mode)
        return await self._rest.patch_settings(
            user_id, corrections=mode, corrections_explicit=True
        )

    async def set_reply_mode(self, user_id: int, mode: str) -> UserSettings:
        validate_reply_mode(mode)
        return await self._rest.patch_settings(user_id, reply_mode=mode)

    async def set_voice_speed(self, user_id: int, speed: str) -> UserSettings:
        validate_voice_speed(speed)
        return await self._rest.patch_settings(user_id, voice_speed=speed)

    async def set_pronouns(self, user_id: int, value: str) -> UserSettings:
        validate_pronouns(value)
        return await self._rest.patch_settings(user_id, pronouns=value)

    async def set_ui_language(self, user_id: int, lang: str) -> UserSettings:
        if not self._translator.has_locale(lang):
            raise ValueError("unsupported_ui_language")
        return await self._rest.patch_settings(user_id, ui_lang=lang)

    async def set_explanations_in_your_language(
        self, user_id: int, enabled: bool
    ) -> UserSettings:
        return await self._rest.patch_settings(
            user_id, explanations_in_your_language=enabled
        )

    async def reset_conversation(self, user_id: int) -> UserSettings:
        return await self._rest.reset_conversation(user_id)

    async def clear_awaiting_topic_change_opener(self, user_id: int) -> UserSettings:
        return await self._rest.patch_settings(
            user_id, clear_awaiting_topic_change_opener=True
        )

    def available_ui_languages(self) -> list[str]:
        return self._translator.available_locales()
