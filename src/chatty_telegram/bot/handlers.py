from __future__ import annotations

import logging
import traceback
from io import BytesIO

from telegram import InlineKeyboardButton, InlineKeyboardMarkup, Update
from telegram.constants import ChatAction, ParseMode
from telegram.error import BadRequest
from telegram.ext import (
    Application,
    CallbackQueryHandler,
    CommandHandler,
    ContextTypes,
    MessageHandler,
    filters,
)

# Monkeypatch Update.effective_user to return a proxy containing the resolved internal user ID
original_effective_user = Update.effective_user
_resolved_user_ids = {}

class UserProxy:
    def __init__(self, obj, resolved_id):
        self._obj = obj
        self._resolved_id = resolved_id
    def __getattr__(self, name):
        if name == "id":
            return self._resolved_id
        return getattr(self._obj, name)
    def __repr__(self):
        return repr(self._obj)

@property
def custom_effective_user(self):
    user = original_effective_user.fget(self)
    resolved_id = _resolved_user_ids.get(self.update_id)
    if user is not None and resolved_id is not None:
        return UserProxy(user, resolved_id)
    return user

Update.effective_user = custom_effective_user

from chatty_telegram.bot.admin_notify import notify_admins_integration_error
from chatty_telegram.bot.chat_action import keep_chat_action
from chatty_telegram.bot.commands import register_bot_commands, set_user_commands
from chatty_telegram.bot.formatters import (
    corrections_label,
    format_language_menu,
    format_user_message_block,
    format_onboarding_intro,
    format_ready,
    level_label,
    pronouns_label,
    reply_mode_label,
    topic_label,
    voice_speed_label,
)
from chatty_telegram.bot.keyboards import (
    change_topic_keyboard,
    corrections_keyboard,
    language_keyboard,
    level_keyboard,
    onboarding_language_keyboard_for,
    pronouns_keyboard,
    reply_mode_keyboard,
    stt_report_keyboard,
    topic_keyboard,
    voice_speed_keyboard,
)
from chatty_telegram.bot.transcription_cache import TranscriptionCache
from chatty_telegram.client.rest import FeatureDecision, RestApiError, RestClient
from chatty_telegram.constants import InputSource, MAX_VOICE_DURATION_SECONDS, PENDING_AWAITING_CUSTOM_TOPIC
from chatty_telegram.i18n.translator import Translator
from chatty_telegram.models import CorrectionResult, MessageResponse, UserSettings
from chatty_telegram.services.settings import SettingsFacade

logger = logging.getLogger(__name__)

HELP_COPY_FEATURE_KEY = "help-copy-v2"
LEVEL_SETTINGS_FEATURE_KEY = "command-level-settings"
TOPIC_SETTINGS_FEATURE_KEY = "command-topic-settings"
CORRECTION_SETTINGS_FEATURE_KEY = "command-correction-settings"
PRONOUN_SETTINGS_FEATURE_KEY = "command-pronoun-settings"
REPLY_MODE_SETTINGS_FEATURE_KEY = "command-reply-mode-settings"
VOICE_SPEED_SETTINGS_FEATURE_KEY = "command-voice-speed-settings"
LANGUAGE_SETTINGS_FEATURE_KEY = "command-language-settings"
RESET_CONVERSATION_FEATURE_KEY = "command-reset-conversation"
RU_LANGUAGE_FEATURE_KEY = "language-ru"
STT_CORRECTION_REPORTS_FEATURE_KEY = "stt-correction-reports"


class BotHandlers:
    def __init__(
        self,
        rest: RestClient,
        settings_service: SettingsFacade,
        translator: Translator,
        transcription_cache: TranscriptionCache | None = None,
    ) -> None:
        self._rest = rest
        self._settings_service = settings_service
        self._translator = translator
        self._transcription_cache = transcription_cache or TranscriptionCache(rest)

    def _telegram_user(self, update: Update):
        return update.effective_user

    async def _upsert_user(self, update: Update) -> int:
        if getattr(update, "_resolved_user_id", None) is not None:
            return update._resolved_user_id
        user = self._telegram_user(update)
        if user is None:
            return 0

        telegram_id = user.id
        if hasattr(user, "_obj"):
            telegram_id = user._obj.id

        username = user.username if isinstance(user.username, str) else None
        first_name = user.first_name if isinstance(user.first_name, str) else None
        user_id = await self._rest.telegram_service_upsert(
            telegram_id,
            username=username,
            first_name=first_name,
        )
        _resolved_user_ids[update.update_id] = user_id
        if len(_resolved_user_ids) > 10000:
            # Simple eviction to prevent memory leak
            keys_to_delete = list(_resolved_user_ids.keys())[:5000]
            for k in keys_to_delete:
                _resolved_user_ids.pop(k, None)
        return user_id

    async def _reply_access_denied(
        self, update: Update, user_settings: UserSettings, result
    ) -> None:
        lang = user_settings.ui_lang
        if result.reason == "banned":
            text = self._t(lang, "access.banned")
        elif result.reason == "private":
            text = result.maintenance_message or self._t(lang, "error.llm_failed")
        elif result.reason == "rate_limited" and result.reset_at is not None:
            reset = result.reset_at.strftime("%Y-%m-%d %H:%M UTC")
            if result.limit_window == "short":
                text = self._t(
                    lang,
                    "access.rate_limit_short",
                    reset=reset,
                    count=str(result.rate_limit_short_count),
                    hours=str(result.rate_limit_short_hours),
                )
            else:
                text = self._t(
                    lang,
                    "access.rate_limit_long",
                    reset=reset,
                    count=str(result.rate_limit_long_count),
                    days=str(result.rate_limit_long_days),
                )
        else:
            text = self._t(lang, "error.llm_failed")
        if update.message:
            await update.message.reply_text(text)
        elif update.callback_query and update.callback_query.message:
            await update.callback_query.message.reply_text(text)

    async def _guard_general(self, update: Update) -> bool:
        await self._upsert_user(update)
        user_id = update.effective_user.id
        user_settings = await self._settings_service.get_settings(user_id)
        result = await self._rest.check_access(user_id, billable=False)
        if not result.allowed:
            await self._reply_access_denied(update, user_settings, result)
            return False
        return True

    async def _guard_billable(self, update: Update) -> bool:
        await self._upsert_user(update)
        user_id = update.effective_user.id
        user_settings = await self._settings_service.get_settings(user_id)
        result = await self._rest.check_access(user_id, billable=True)
        if not result.allowed:
            await self._reply_access_denied(update, user_settings, result)
            return False
        return True

    def _t(self, lang: str, key: str, **params: str) -> str:
        return self._translator.t(lang, key, **params)

    def _processing_chat_action(self, user_settings: UserSettings) -> ChatAction:
        if user_settings.reply_mode == "voice":
            return ChatAction.RECORD_VOICE
        return ChatAction.TYPING

    async def _feature_decision(
        self, user_id: int, feature_key: str
    ) -> FeatureDecision | None:
        try:
            return await self._rest.evaluate_feature(user_id, feature_key)
        except RestApiError:
            logger.warning(
                "Failed to evaluate feature %s for user %s",
                feature_key,
                user_id,
                exc_info=True,
            )
            return None

    async def _record_feature_exposure(
        self,
        user_id: int,
        feature_key: str,
        *,
        surface: str,
        metadata: dict[str, object] | None = None,
    ) -> None:
        try:
            await self._rest.record_feature_exposure(
                user_id,
                feature_key,
                surface=surface,
                metadata=metadata or {},
            )
        except RestApiError:
            logger.warning(
                "Failed to record feature exposure for %s and user %s",
                feature_key,
                user_id,
                exc_info=True,
            )

    async def _ensure_feature_enabled(
        self,
        update: Update,
        user_settings: UserSettings,
        feature_key: str,
        *,
        surface: str,
        expose: bool = True,
        alert: bool = False,
    ) -> bool:
        user_id = update.effective_user.id
        decision = await self._feature_decision(user_id, feature_key)
        if decision is None:
            return True
        if not decision.enabled:
            text = self._t(user_settings.ui_lang, "feature.unavailable")
            if alert and update.callback_query is not None:
                await update.callback_query.answer(text, show_alert=True)
            elif update.message is not None:
                await update.message.reply_text(text)
            elif update.callback_query is not None and update.callback_query.message:
                await update.callback_query.message.reply_text(text)
            return False
        if expose:
            await self._record_feature_exposure(
                user_id,
                feature_key,
                surface=surface,
                metadata={"variant": decision.variant_key or "on"},
            )
        return True

    async def _available_ui_languages(self, user_id: int) -> tuple[str, ...]:
        decision = await self._feature_decision(user_id, RU_LANGUAGE_FEATURE_KEY)
        if decision is None or decision.enabled:
            return ("en", "ru")
        return ("en",)

    async def _edit_transcript_with_correction(
        self,
        transcript_message,
        lang: str,
        user_text: str,
        correction: CorrectionResult,
    ) -> None:
        user_message_text, use_html = format_user_message_block(
            self._translator, lang, user_text, correction
        )
        try:
            await transcript_message.edit_text(
                user_message_text,
                parse_mode=ParseMode.HTML if use_html else None,
            )
        except BadRequest as exc:
            if "message is not modified" not in str(exc).lower():
                raise

    async def _report_integration_error(
        self,
        context: ContextTypes.DEFAULT_TYPE,
        user_id: int,
        step: str,
        exc: BaseException,
        *,
        traceback_text: str | None = None,
    ) -> None:
        logger.exception("Integration error in %s for user %s", step, user_id)
        await notify_admins_integration_error(
            context.bot,
            self._rest.admin_telegram_ids,
            user_id=user_id,
            step=step,
            exc=exc,
            traceback_text=traceback_text,
        )

    async def _report_response_integration_errors(
        self,
        context: ContextTypes.DEFAULT_TYPE,
        user_id: int,
        response: MessageResponse,
    ) -> None:
        for detail in response.integration_errors:
            await notify_admins_integration_error(
                context.bot,
                self._rest.admin_telegram_ids,
                user_id=user_id,
                step=detail.step,
                exc=RuntimeError(detail.error),
                traceback_text=detail.traceback,
            )

    async def _ensure_onboarding_complete(
        self, update: Update, user_settings: UserSettings
    ) -> bool:
        if user_settings.pronouns is not None:
            return True
        await update.message.reply_text(
            self._t(user_settings.ui_lang, "onboarding.required")
        )
        return False

    async def start(self, update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
        if not await self._guard_general(update):
            return
        user_id = update.effective_user.id
        user_settings = await self._settings_service.get_settings(user_id)
        try:
            await self._rest.create_analytics_event(
                event_name="user.started",
                user_id=user_id,
                metadata={
                    "username_present": update.effective_user.username is not None,
                    "ui_lang": user_settings.ui_lang,
                },
            )
        except RestApiError:
            logger.warning(
                "Failed to record start event for user %s",
                user_id,
                exc_info=True,
            )
        if user_settings.pronouns is None:
            languages = await self._available_ui_languages(user_id)
            await update.message.reply_text(
                format_onboarding_intro(self._translator, user_settings),
                reply_markup=onboarding_language_keyboard_for(
                    self._translator, languages
                ),
            )
            return
        await update.message.reply_text(
            self._t(user_settings.ui_lang, "start.back")
        )

    async def onboarding_language_callback(
        self, update: Update, context: ContextTypes.DEFAULT_TYPE
    ) -> None:
        if not await self._guard_general(update):
            return
        query = update.callback_query
        user_id = update.effective_user.id
        choice = query.data.split(":", 1)[1]
        if choice == "ru":
            decision = await self._feature_decision(user_id, RU_LANGUAGE_FEATURE_KEY)
            if decision is not None and not decision.enabled:
                current = await self._settings_service.get_settings(user_id)
                await query.answer(
                    self._t(current.ui_lang, "feature.unavailable"), show_alert=True
                )
                return
        await query.answer()
        try:
            updated = await self._settings_service.set_ui_language(user_id, choice)
        except ValueError:
            updated = await self._settings_service.get_settings(user_id)
        lang = updated.ui_lang
        if query.message is not None:
            await set_user_commands(
                context.bot,
                query.message.chat_id,
                self._translator,
                lang,
                include_start=True,
            )
        await query.edit_message_text(
            self._t(lang, "onboarding.choose_level"),
            reply_markup=level_keyboard(self._translator, lang),
        )

    async def help_command(self, update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
        if not await self._guard_general(update):
            return
        user_id = update.effective_user.id
        user_settings = await self._settings_service.get_settings(user_id)
        decision = await self._help_copy_decision(user_id)
        text = self._help_text(user_settings.ui_lang, decision)
        await update.message.reply_text(text)
        if decision is not None and decision.enabled:
            try:
                await self._rest.record_feature_exposure(
                    user_id,
                    HELP_COPY_FEATURE_KEY,
                    surface="bot.help",
                    metadata={"variant": decision.variant_key or "on"},
                )
            except RestApiError:
                logger.warning(
                    "Failed to record feature exposure for %s and user %s",
                    HELP_COPY_FEATURE_KEY,
                    user_id,
                    exc_info=True,
                )

    async def _help_copy_decision(self, user_id: int) -> FeatureDecision | None:
        try:
            decision = await self._rest.evaluate_feature(user_id, HELP_COPY_FEATURE_KEY)
        except RestApiError:
            logger.warning(
                "Failed to evaluate feature %s for user %s",
                HELP_COPY_FEATURE_KEY,
                user_id,
                exc_info=True,
            )
            return None
        if not decision.enabled:
            return None
        return decision

    def _help_text(self, lang: str, decision: FeatureDecision | None) -> str:
        text = self._t(lang, "help.text")
        if decision is None or not decision.enabled:
            return text
        if decision.variant_key == "guided":
            return f"{text}\n\n{self._t(lang, 'help.v2.guided_tip')}"
        return text

    async def level_command(self, update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
        if not await self._guard_general(update):
            return
        user_settings = await self._settings_service.get_settings(update.effective_user.id)
        lang = user_settings.ui_lang
        if not await self._ensure_feature_enabled(
            update,
            user_settings,
            LEVEL_SETTINGS_FEATURE_KEY,
            surface="bot.command.level",
        ):
            return
        await update.message.reply_text(
            self._t(lang, "levels.choose"),
            reply_markup=level_keyboard(self._translator, lang),
        )

    async def level_callback(self, update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
        if not await self._guard_general(update):
            return
        query = update.callback_query
        user_id = update.effective_user.id
        user_settings = await self._settings_service.get_settings(user_id)
        lang = user_settings.ui_lang
        if user_settings.pronouns is not None and not await self._ensure_feature_enabled(
            update,
            user_settings,
            LEVEL_SETTINGS_FEATURE_KEY,
            surface="bot.callback.level",
            alert=True,
        ):
            return
        await query.answer()
        level = query.data.split(":", 1)[1]
        try:
            updated = await self._settings_service.set_level(user_id, level)
        except ValueError:
            await query.edit_message_text(self._t(lang, "error.invalid_level"))
            return
        if updated.pronouns is None:
            await query.edit_message_text(
                self._t(lang, "onboarding.choose_pronouns"),
                reply_markup=pronouns_keyboard(self._translator, lang),
            )
            return
        await query.edit_message_text(
            self._t(
                lang,
                "settings.level_set",
                level=level_label(self._translator, lang, updated.level),
            )
        )

    async def topics_command(self, update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
        if not await self._guard_general(update):
            return
        user_settings = await self._settings_service.get_settings(update.effective_user.id)
        lang = user_settings.ui_lang
        if not await self._ensure_feature_enabled(
            update,
            user_settings,
            TOPIC_SETTINGS_FEATURE_KEY,
            surface="bot.command.topics",
        ):
            return
        await update.message.reply_text(
            self._t(lang, "topics.choose"),
            reply_markup=topic_keyboard(self._translator, lang),
        )

    async def change_topic_callback(self, update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
        if not await self._guard_general(update):
            return
        query = update.callback_query
        user_settings = await self._settings_service.get_settings(update.effective_user.id)
        lang = user_settings.ui_lang
        if not await self._ensure_feature_enabled(
            update,
            user_settings,
            TOPIC_SETTINGS_FEATURE_KEY,
            surface="bot.callback.change_topic",
            alert=True,
        ):
            return
        await query.answer()
        await query.message.reply_text(
            self._t(lang, "topics.choose"),
            reply_markup=topic_keyboard(self._translator, lang),
        )

    async def topic_custom_callback(self, update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
        if not await self._guard_general(update):
            return
        query = update.callback_query
        user_id = update.effective_user.id
        user_settings = await self._settings_service.get_settings(user_id)
        lang = user_settings.ui_lang
        if not await self._ensure_feature_enabled(
            update,
            user_settings,
            TOPIC_SETTINGS_FEATURE_KEY,
            surface="bot.callback.topic_custom",
            alert=True,
        ):
            return
        await query.answer()
        await self._settings_service.begin_custom_topic(user_id)
        await query.edit_message_text(self._t(lang, "topics.custom_prompt"))

    async def topic_callback(self, update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
        if not await self._guard_general(update):
            return
        query = update.callback_query
        user_id = update.effective_user.id
        user_settings = await self._settings_service.get_settings(user_id)
        lang = user_settings.ui_lang
        if not await self._ensure_feature_enabled(
            update,
            user_settings,
            TOPIC_SETTINGS_FEATURE_KEY,
            surface="bot.callback.topic",
            alert=True,
        ):
            return
        await query.answer()
        topic = query.data.split(":", 1)[1]
        was_awaiting = user_settings.awaiting_topic_change_opener
        try:
            updated = await self._settings_service.set_topic(user_id, topic)
        except ValueError:
            await query.edit_message_text(self._t(lang, "error.invalid_topic"))
            return
        await query.edit_message_text(
            self._t(
                lang,
                "settings.topic_set",
                topic=topic_label(self._translator, lang, updated.topic),
            )
        )
        if was_awaiting:
            await self._settings_service.clear_awaiting_topic_change_opener(user_id)
            await self._send_opener(query.message, user_id, context)

    async def corrections_command(self, update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
        if not await self._guard_general(update):
            return
        user_settings = await self._settings_service.get_settings(update.effective_user.id)
        lang = user_settings.ui_lang
        if not await self._ensure_feature_enabled(
            update,
            user_settings,
            CORRECTION_SETTINGS_FEATURE_KEY,
            surface="bot.command.corrections",
        ):
            return
        await update.message.reply_text(
            self._t(lang, "corrections.choose"),
            reply_markup=corrections_keyboard(self._translator, lang),
        )

    async def corrections_callback(self, update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
        if not await self._guard_general(update):
            return
        query = update.callback_query
        user_id = update.effective_user.id
        user_settings = await self._settings_service.get_settings(user_id)
        lang = user_settings.ui_lang
        if not await self._ensure_feature_enabled(
            update,
            user_settings,
            CORRECTION_SETTINGS_FEATURE_KEY,
            surface="bot.callback.corrections",
            alert=True,
        ):
            return
        await query.answer()
        mode = query.data.split(":", 1)[1]
        try:
            updated = await self._settings_service.set_corrections(user_id, mode)
        except ValueError:
            await query.edit_message_text(self._t(lang, "error.invalid_corrections"))
            return
        await query.edit_message_text(
            self._t(
                lang,
                "settings.corrections_set",
                mode=corrections_label(self._translator, lang, updated.corrections or ""),
            )
        )

    async def reply_mode_command(self, update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
        if not await self._guard_general(update):
            return
        user_settings = await self._settings_service.get_settings(update.effective_user.id)
        lang = user_settings.ui_lang
        if not await self._ensure_feature_enabled(
            update,
            user_settings,
            REPLY_MODE_SETTINGS_FEATURE_KEY,
            surface="bot.command.reply_mode",
        ):
            return
        await update.message.reply_text(
            self._t(lang, "reply_mode.choose"),
            reply_markup=reply_mode_keyboard(self._translator, lang),
        )

    async def reply_mode_callback(self, update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
        if not await self._guard_general(update):
            return
        query = update.callback_query
        user_id = update.effective_user.id
        user_settings = await self._settings_service.get_settings(user_id)
        lang = user_settings.ui_lang
        if not await self._ensure_feature_enabled(
            update,
            user_settings,
            REPLY_MODE_SETTINGS_FEATURE_KEY,
            surface="bot.callback.reply_mode",
            alert=True,
        ):
            return
        await query.answer()
        mode = query.data.split(":", 1)[1]
        try:
            updated = await self._settings_service.set_reply_mode(user_id, mode)
        except ValueError:
            await query.edit_message_text(self._t(lang, "error.invalid_reply_mode"))
            return
        await query.edit_message_text(
            self._t(
                lang,
                "settings.reply_mode_set",
                mode=reply_mode_label(self._translator, lang, updated.reply_mode),
            )
        )

    async def voice_speed_command(self, update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
        if not await self._guard_general(update):
            return
        user_settings = await self._settings_service.get_settings(update.effective_user.id)
        lang = user_settings.ui_lang
        if not await self._ensure_feature_enabled(
            update,
            user_settings,
            VOICE_SPEED_SETTINGS_FEATURE_KEY,
            surface="bot.command.voice_speed",
        ):
            return
        await update.message.reply_text(
            self._t(lang, "voice_speed.choose"),
            reply_markup=voice_speed_keyboard(self._translator, lang),
        )

    async def voice_speed_callback(self, update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
        if not await self._guard_general(update):
            return
        query = update.callback_query
        user_id = update.effective_user.id
        user_settings = await self._settings_service.get_settings(user_id)
        lang = user_settings.ui_lang
        if not await self._ensure_feature_enabled(
            update,
            user_settings,
            VOICE_SPEED_SETTINGS_FEATURE_KEY,
            surface="bot.callback.voice_speed",
            alert=True,
        ):
            return
        await query.answer()
        speed = query.data.split(":", 1)[1]
        try:
            updated = await self._settings_service.set_voice_speed(user_id, speed)
        except ValueError:
            await query.edit_message_text(self._t(lang, "error.invalid_voice_speed"))
            return
        await query.edit_message_text(
            self._t(
                lang,
                "settings.voice_speed_set",
                speed=voice_speed_label(self._translator, lang, updated.voice_speed),
            )
        )

    async def pronouns_command(self, update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
        if not await self._guard_general(update):
            return
        user_settings = await self._settings_service.get_settings(update.effective_user.id)
        lang = user_settings.ui_lang
        if not await self._ensure_feature_enabled(
            update,
            user_settings,
            PRONOUN_SETTINGS_FEATURE_KEY,
            surface="bot.command.pronouns",
        ):
            return
        await update.message.reply_text(
            self._t(lang, "pronouns.choose"),
            reply_markup=pronouns_keyboard(self._translator, lang),
        )

    async def pronouns_callback(self, update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
        if not await self._guard_general(update):
            return
        query = update.callback_query
        user_id = update.effective_user.id
        user_settings = await self._settings_service.get_settings(user_id)
        lang = user_settings.ui_lang
        value = query.data.split(":", 1)[1]
        was_onboarding = user_settings.pronouns is None
        if not was_onboarding and not await self._ensure_feature_enabled(
            update,
            user_settings,
            PRONOUN_SETTINGS_FEATURE_KEY,
            surface="bot.callback.pronouns",
            alert=True,
        ):
            return
        await query.answer()
        try:
            updated = await self._settings_service.set_pronouns(user_id, value)
        except ValueError:
            await query.edit_message_text(self._t(lang, "error.invalid_pronouns"))
            return
        if was_onboarding:
            await query.edit_message_text(
                format_ready(self._translator, updated)
            )
            try:
                await self._rest.create_analytics_event(
                    event_name="onboarding.completed",
                    user_id=user_id,
                    metadata={
                        "ui_lang": updated.ui_lang,
                        "level": updated.level,
                        "pronouns": updated.pronouns or "",
                    },
                )
            except RestApiError:
                logger.warning(
                    "Failed to record onboarding completion for user %s",
                    user_id,
                    exc_info=True,
                )
            if query.message is not None:
                await set_user_commands(
                    context.bot,
                    query.message.chat_id,
                    self._translator,
                    lang,
                    include_start=False,
                )
            return
        await query.edit_message_text(
            self._t(
                lang,
                "settings.pronouns_set",
                pronouns=pronouns_label(self._translator, lang, updated.pronouns or ""),
            )
        )

    async def language_command(self, update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
        if not await self._guard_general(update):
            return
        user_id = update.effective_user.id
        user_settings = await self._settings_service.get_settings(user_id)
        if not await self._ensure_feature_enabled(
            update,
            user_settings,
            LANGUAGE_SETTINGS_FEATURE_KEY,
            surface="bot.command.language",
        ):
            return
        languages = await self._available_ui_languages(user_id)
        await update.message.reply_text(
            format_language_menu(self._translator, user_settings),
            reply_markup=language_keyboard(self._translator, user_settings, languages),
        )

    async def ui_language_callback(self, update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
        if not await self._guard_general(update):
            return
        query = update.callback_query
        user_id = update.effective_user.id
        user_settings = await self._settings_service.get_settings(user_id)
        if not await self._ensure_feature_enabled(
            update,
            user_settings,
            LANGUAGE_SETTINGS_FEATURE_KEY,
            surface="bot.callback.ui_language",
            expose=False,
            alert=True,
        ):
            return
        value = query.data.split(":", 1)[1]
        languages = await self._available_ui_languages(user_id)
        if value not in languages:
            await query.answer(
                self._t(user_settings.ui_lang, "feature.unavailable"),
                show_alert=True,
            )
            return
        try:
            updated = await self._settings_service.set_ui_language(user_id, value)
        except ValueError:
            current = await self._settings_service.get_settings(user_id)
            await query.answer(
                self._t(
                    current.ui_lang,
                    "error.unsupported_ui_language",
                    languages=", ".join(self._settings_service.available_ui_languages()),
                ),
                show_alert=True,
            )
            return
        await query.answer()
        if query.message is not None:
            await set_user_commands(
                context.bot,
                query.message.chat_id,
                self._translator,
                updated.ui_lang,
                include_start=updated.pronouns is None,
            )
        await query.edit_message_text(
            format_language_menu(self._translator, updated),
            reply_markup=language_keyboard(self._translator, updated, languages),
        )

    async def explanations_callback(self, update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
        if not await self._guard_general(update):
            return
        query = update.callback_query
        user_id = update.effective_user.id
        user_settings = await self._settings_service.get_settings(user_id)
        if not await self._ensure_feature_enabled(
            update,
            user_settings,
            LANGUAGE_SETTINGS_FEATURE_KEY,
            surface="bot.callback.explanations",
            alert=True,
        ):
            return
        await query.answer()
        languages = await self._available_ui_languages(user_id)
        updated = await self._settings_service.set_explanations_in_your_language(
            user_id, not user_settings.explanations_in_your_language
        )
        await query.edit_message_text(
            format_language_menu(self._translator, updated),
            reply_markup=language_keyboard(self._translator, updated, languages),
        )

    async def reset_command(self, update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
        if not await self._guard_general(update):
            return
        user_id = update.effective_user.id
        user_settings = await self._settings_service.get_settings(user_id)
        lang = user_settings.ui_lang
        if not await self._ensure_onboarding_complete(update, user_settings):
            return
        if not await self._ensure_feature_enabled(
            update,
            user_settings,
            RESET_CONVERSATION_FEATURE_KEY,
            surface="bot.command.reset",
        ):
            return
        await self._settings_service.reset_conversation(user_id)
        await update.message.reply_text(
            self._t(lang, "reset.done"),
            reply_markup=change_topic_keyboard(self._translator, lang),
        )
        await self._send_opener(update.message, user_id, context)

    async def _send_opener(
        self, message, user_id: int, context: ContextTypes.DEFAULT_TYPE
    ) -> None:
        user_settings = await self._settings_service.get_settings(user_id)
        lang = user_settings.ui_lang
        async with keep_chat_action(
            message.chat, self._processing_chat_action(user_settings)
        ):
            try:
                response = await self._rest.generate_opener(user_id)
            except RestApiError:
                await self._report_integration_error(
                    context, user_id, "llm", RuntimeError("pipeline failed")
                )
                await message.reply_text(self._t(lang, "error.llm_failed"))
                return
        await self._report_response_integration_errors(context, user_id, response)
        await self._deliver_reply(message, user_settings, response)

    async def text_message(self, update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
        if not await self._guard_general(update):
            return
        user_id = update.effective_user.id
        user_settings = await self._settings_service.get_settings(user_id)
        if user_settings.pending_action == PENDING_AWAITING_CUSTOM_TOPIC:
            await self._handle_custom_topic_text(update, user_settings, context)
            return
        if not await self._guard_billable(update):
            return
        text = update.message.text or ""
        await self._handle_practice_input(update, context, text, input_source="text")

    async def _handle_custom_topic_text(
        self, update: Update, user_settings: UserSettings, context: ContextTypes.DEFAULT_TYPE
    ) -> None:
        user_id = update.effective_user.id
        lang = user_settings.ui_lang
        text = update.message.text or ""
        was_awaiting = user_settings.awaiting_topic_change_opener
        if not await self._ensure_feature_enabled(
            update,
            user_settings,
            TOPIC_SETTINGS_FEATURE_KEY,
            surface="bot.custom_topic_text",
        ):
            return
        try:
            updated = await self._settings_service.set_custom_topic(user_id, text)
        except ValueError:
            await update.message.reply_text(
                self._t(lang, "error.empty_custom_topic")
            )
            return
        await update.message.reply_text(
            self._t(lang, "topics.custom_set", topic=updated.session_topic_text or "")
        )
        if was_awaiting:
            await self._settings_service.clear_awaiting_topic_change_opener(user_id)
            await self._send_opener(update.message, user_id, context)

    async def voice_message(self, update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
        if not await self._guard_billable(update):
            return
        user_id = update.effective_user.id
        user_settings = await self._settings_service.get_settings(user_id)
        if not await self._ensure_onboarding_complete(update, user_settings):
            return
        lang = user_settings.ui_lang
        voice = update.message.voice
        if voice is None:
            return
        if voice.duration > MAX_VOICE_DURATION_SECONDS:
            await update.message.reply_text(self._t(lang, "error.voice_too_long"))
            return
        action = self._processing_chat_action(user_settings)
        async with keep_chat_action(update.message.chat, action):
            telegram_file = await context.bot.get_file(voice.file_id)
            audio_bytes = bytes(await telegram_file.download_as_bytearray())
            transcript_message = await update.message.reply_text("…", parse_mode=None)
            try:
                transcript, stt_ms = await self._rest.transcribe_voice(
                    user_id,
                    audio_bytes,
                    chat_id=transcript_message.chat_id,
                    message_id=transcript_message.message_id,
                    voice_file_id=voice.file_id,
                )
            except RestApiError as exc:
                await transcript_message.delete()
                await self._report_integration_error(context, user_id, "stt", exc)
                await update.message.reply_text(self._t(lang, "error.stt_failed"))
                return
            if not transcript.strip():
                await transcript_message.delete()
                await update.message.reply_text(self._t(lang, "error.stt_empty"))
                return
            report_decision = await self._feature_decision(
                user_id, STT_CORRECTION_REPORTS_FEATURE_KEY
            )
            await transcript_message.edit_text(transcript)
            if report_decision is None or report_decision.enabled:
                await transcript_message.edit_reply_markup(
                    reply_markup=stt_report_keyboard(
                        self._translator, lang, transcript_message.message_id
                    )
                )
                if report_decision is not None:
                    await self._record_feature_exposure(
                        user_id,
                        STT_CORRECTION_REPORTS_FEATURE_KEY,
                        surface="bot.voice.stt_report_button",
                        metadata={"variant": report_decision.variant_key or "on"},
                    )
            await self._handle_practice_input(
                update,
                context,
                transcript,
                input_source="voice",
                stt_ms=stt_ms,
                skip_chat_action=True,
                transcript_message=transcript_message,
            )

    async def stt_report_callback(self, update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
        if not await self._guard_general(update):
            return
        query = update.callback_query
        user_settings = await self._settings_service.get_settings(update.effective_user.id)
        lang = user_settings.ui_lang
        if not await self._ensure_feature_enabled(
            update,
            user_settings,
            STT_CORRECTION_REPORTS_FEATURE_KEY,
            surface="bot.callback.stt_report",
            alert=True,
        ):
            return
        message_id = int(query.data.split(":", 1)[1])
        chat_id = query.message.chat_id
        user_id = update.effective_user.id
        try:
            created = await self._rest.create_stt_report(
                user_id,
                chat_id,
                message_id,
                query.message.text or "",
                "",
            )
        except RestApiError:
            await query.answer(self._t(lang, "stt.report_unavailable"), show_alert=True)
            return
        if not created:
            await query.answer(self._t(lang, "stt.report_already"), show_alert=True)
            return
        await query.answer()
        await query.edit_message_reply_markup(reply_markup=None)
        await query.message.reply_text(self._t(lang, "stt.report_confirmed"))

    async def show_text_callback(self, update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
        if not await self._guard_general(update):
            return
        query = update.callback_query
        user_settings = await self._settings_service.get_settings(update.effective_user.id)
        lang = user_settings.ui_lang
        message_id = int(query.data.split(":", 1)[1])
        chat_id = query.message.chat_id
        text = await self._transcription_cache.get(chat_id, message_id)
        if text is None:
            await query.answer(self._t(lang, "voice.transcription_unavailable"), show_alert=True)
            return
        await query.answer()
        await query.message.reply_text(text, reply_to_message_id=message_id)
        try:
            await query.edit_message_reply_markup(reply_markup=None)
        except BadRequest as exc:
            if "message is not modified" not in str(exc).lower():
                raise

    async def _handle_practice_input(
        self,
        update: Update,
        context: ContextTypes.DEFAULT_TYPE,
        text: str,
        *,
        input_source: InputSource,
        stt_ms: int | None = None,
        skip_chat_action: bool = False,
        transcript_message=None,
    ) -> None:
        user_id = update.effective_user.id
        user_settings = await self._settings_service.get_settings(user_id)
        if not await self._ensure_onboarding_complete(update, user_settings):
            return
        lang = user_settings.ui_lang
        correction_mode = self._settings_service.effective_correction_mode(user_settings)

        async def _run_pipeline() -> None:
            transcript = transcript_message
            if transcript is None:
                transcript = await update.message.reply_text(text, parse_mode=None)
            request_id = (
                f"telegram:{update.effective_chat.id}:{update.effective_message.message_id}:"
                f"{input_source}"
            )

            try:
                response = await self._rest.process_message(
                    user_id,
                    text,
                    correction_mode,
                    input_source=input_source,
                    stt_ms=stt_ms,
                    request_id=request_id,
                    idempotency_key=request_id,
                )
            except RestApiError:
                await self._report_integration_error(
                    context, user_id, "llm", RuntimeError("pipeline failed")
                )
                await update.message.reply_text(self._t(lang, "error.llm_failed"))
                return
            if response.correction is not None:
                await self._edit_transcript_with_correction(
                    transcript, lang, text, response.correction
                )
            await self._report_response_integration_errors(context, user_id, response)
            await self._send_reply(update, user_settings, response)

        if skip_chat_action:
            await _run_pipeline()
            return
        async with keep_chat_action(
            update.message.chat, self._processing_chat_action(user_settings)
        ):
            await _run_pipeline()

    async def _send_reply(
        self,
        update: Update,
        user_settings: UserSettings,
        response: MessageResponse,
    ) -> None:
        await self._deliver_reply(update.message, user_settings, response)

    async def _deliver_reply(
        self,
        message,
        user_settings: UserSettings,
        response: MessageResponse,
    ) -> None:
        lang = user_settings.ui_lang
        if user_settings.reply_mode == "text" or response.reply_audio is None:
            text = response.reply
            if response.tts_failed:
                text = f"{response.reply}\n\n{self._t(lang, 'voice.tts_fallback')}"
            await message.reply_text(text)
            return
        voice_msg = await message.reply_voice(BytesIO(response.reply_audio))
        await self._transcription_cache.put(
            message.chat_id, voice_msg.message_id, response.reply
        )
        keyboard = InlineKeyboardMarkup(
            [
                [
                    InlineKeyboardButton(
                        self._t(lang, "voice.show_text"),
                        callback_data=f"show_text:{voice_msg.message_id}",
                    )
                ]
            ]
        )
        await voice_msg.edit_reply_markup(reply_markup=keyboard)

    async def unknown_command(self, update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
        if not await self._guard_general(update):
            return
        user_settings = await self._settings_service.get_settings(update.effective_user.id)
        await update.message.reply_text(
            self._t(user_settings.ui_lang, "error.unknown_command")
        )


def build_application(
    settings,
    rest: RestClient,
    settings_service: SettingsFacade,
    translator: Translator,
) -> Application:
    handlers = BotHandlers(rest, settings_service, translator)

    async def _post_init(application: Application) -> None:
        await rest.load_bot_meta()
        await register_bot_commands(application, translator)

    app = (
        Application.builder()
        .token(settings.telegram_bot_token)
        .post_init(_post_init)
        .build()
    )
    app.bot_data["rest"] = rest
    app.add_handler(CommandHandler("start", handlers.start))
    app.add_handler(CommandHandler("help", handlers.help_command))
    app.add_handler(CommandHandler("level", handlers.level_command))
    app.add_handler(CommandHandler("topics", handlers.topics_command))
    app.add_handler(CommandHandler("corrections", handlers.corrections_command))
    app.add_handler(CommandHandler("reply_mode", handlers.reply_mode_command))
    app.add_handler(CommandHandler("pronouns", handlers.pronouns_command))
    app.add_handler(CommandHandler("voice_speed", handlers.voice_speed_command))
    app.add_handler(CommandHandler("language", handlers.language_command))
    app.add_handler(CommandHandler("reset", handlers.reset_command))
    app.add_handler(
        CallbackQueryHandler(
            handlers.onboarding_language_callback, pattern=r"^onboarding_lang:"
        )
    )
    app.add_handler(CallbackQueryHandler(handlers.level_callback, pattern=r"^level:"))
    app.add_handler(
        CallbackQueryHandler(handlers.change_topic_callback, pattern=r"^change_topic$")
    )
    app.add_handler(
        CallbackQueryHandler(handlers.topic_custom_callback, pattern=r"^topic_custom$")
    )
    app.add_handler(CallbackQueryHandler(handlers.topic_callback, pattern=r"^topic:"))
    app.add_handler(
        CallbackQueryHandler(handlers.ui_language_callback, pattern=r"^ui_lang:")
    )
    app.add_handler(
        CallbackQueryHandler(
            handlers.explanations_callback, pattern=r"^explanations:toggle$"
        )
    )
    app.add_handler(
        CallbackQueryHandler(handlers.corrections_callback, pattern=r"^corrections:")
    )
    app.add_handler(
        CallbackQueryHandler(handlers.reply_mode_callback, pattern=r"^reply_mode:")
    )
    app.add_handler(
        CallbackQueryHandler(handlers.pronouns_callback, pattern=r"^pronouns:")
    )
    app.add_handler(
        CallbackQueryHandler(handlers.voice_speed_callback, pattern=r"^voice_speed:")
    )
    app.add_handler(CallbackQueryHandler(handlers.show_text_callback, pattern=r"^show_text:"))
    app.add_handler(
        CallbackQueryHandler(handlers.stt_report_callback, pattern=r"^stt_report:")
    )
    
    from chatty_telegram.bot.phrase_job import phrase_feedback_callback, broadcast_phrase_job
    app.add_handler(
        CallbackQueryHandler(phrase_feedback_callback, pattern=r"^phrase_feedback:")
    )

    if app.job_queue:
        app.job_queue.run_repeating(broadcast_phrase_job, interval=60, first=10)
    
    app.add_handler(MessageHandler(filters.COMMAND, handlers.unknown_command))
    app.add_handler(MessageHandler(filters.TEXT & ~filters.COMMAND, handlers.text_message))
    app.add_handler(MessageHandler(filters.VOICE, handlers.voice_message))
    return app
