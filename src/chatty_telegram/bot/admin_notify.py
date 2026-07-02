from __future__ import annotations

import logging
import traceback

from telegram import Bot

logger = logging.getLogger(__name__)

_TELEGRAM_MESSAGE_LIMIT = 4096


async def notify_admins_llm_fallback(
    bot: Bot,
    admin_telegram_ids: frozenset[int],
    *,
    user_id: int | None,
    step: str,
    primary_provider: str,
    fallback_provider: str,
    attempts: int,
    exc: BaseException,
) -> None:
    if not admin_telegram_ids:
        return
    message = (
        f"LLM fallback used\n"
        f"step={step}\n"
        f"user_id={user_id}\n"
        f"primary={primary_provider} failed after {attempts} attempts\n"
        f"fallback={fallback_provider}\n"
        f"{type(exc).__name__}: {exc}"
    )
    for admin_id in admin_telegram_ids:
        try:
            await bot.send_message(admin_id, message)
        except Exception:  # noqa: BLE001
            logger.exception("Failed to notify admin %s about LLM fallback", admin_id)


async def notify_admins_integration_error(
    bot: Bot,
    admin_telegram_ids: frozenset[int],
    *,
    user_id: int,
    step: str,
    exc: BaseException,
    traceback_text: str | None = None,
) -> None:
    if not admin_telegram_ids:
        return
    tb = traceback_text or traceback.format_exc()
    if not tb or tb.strip() == "NoneType: None":
        tb = "".join(traceback.format_exception(type(exc), exc, exc.__traceback__))
    message = (
        f"Integration error: {step}\n"
        f"user_id={user_id}\n"
        f"{type(exc).__name__}: {exc}\n\n"
        f"{tb}"
    )
    if len(message) > _TELEGRAM_MESSAGE_LIMIT:
        message = message[: _TELEGRAM_MESSAGE_LIMIT - 20] + "\n…(truncated)"
    for admin_id in admin_telegram_ids:
        try:
            await bot.send_message(admin_id, message)
        except Exception:  # noqa: BLE001
            logger.exception("Failed to notify admin %s about integration error", admin_id)
