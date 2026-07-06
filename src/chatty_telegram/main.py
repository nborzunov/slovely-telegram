from __future__ import annotations

import logging

from chatty_telegram.bot.handlers import build_application
from chatty_telegram.client.rest import RestClient
from chatty_telegram.config import Settings
from chatty_telegram.i18n.translator import Translator
from chatty_telegram.services.settings import SettingsFacade

logging.basicConfig(
    format="%(asctime)s - %(name)s - %(levelname)s - %(message)s",
    level=logging.INFO,
)
logger = logging.getLogger(__name__)


def _run_polling(app, settings: Settings) -> None:
    logger.info("Starting Telegram bot in polling mode (REST: %s)", settings.chatty_rest_url)
    app.run_polling(drop_pending_updates=True)


def _run_webhook(app, settings: Settings) -> None:
    webhook_target = f"{settings.webhook_url}{settings.webhook_path}"
    logger.info(
        "Starting Telegram bot in webhook mode (listen %s:%s, url %s)",
        settings.webhook_listen_host,
        settings.webhook_port,
        webhook_target,
    )
    app.run_webhook(
        listen=settings.webhook_listen_host,
        port=settings.webhook_port,
        url_path=settings.webhook_path.lstrip("/"),
        webhook_url=webhook_target,
        secret_token=settings.webhook_secret or None,
        drop_pending_updates=True,
    )


def main() -> None:
    settings = Settings.from_env()
    rest = RestClient(settings)
    translator = Translator(settings.locales_dir)
    settings_service = SettingsFacade(rest, translator)
    app = build_application(settings, rest, settings_service, translator)
    if settings.telegram_mode == "webhook":
        _run_webhook(app, settings)
    else:
        _run_polling(app, settings)


if __name__ == "__main__":
    main()
