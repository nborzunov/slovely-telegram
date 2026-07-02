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


def main() -> None:
    settings = Settings.from_env()
    rest = RestClient(settings)
    translator = Translator(settings.locales_dir)
    settings_service = SettingsFacade(rest, translator)
    app = build_application(settings, rest, settings_service, translator)
    logger.info("Chatty Telegram bot starting (REST: %s)", settings.chatty_rest_url)
    app.run_polling(drop_pending_updates=True)


if __name__ == "__main__":
    main()
