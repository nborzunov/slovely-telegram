from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path
from urllib.parse import urlparse, urlunparse

from dotenv import load_dotenv


def _env_str(name: str, default: str = "") -> str:
    return os.getenv(name, default).strip()


def _normalize_webhook_path(path: str) -> str:
    normalized = path.strip() or "/webhook"
    if not normalized.startswith("/"):
        normalized = f"/{normalized}"
    return normalized


def _is_railway() -> bool:
    return bool(os.getenv("RAILWAY_ENVIRONMENT") or os.getenv("RAILWAY_PROJECT_ID"))


def _resolve_rest_url(raw: str) -> str:
    url = raw.strip().rstrip("/")
    if not url:
        raise ValueError("CHATTY_REST_URL is required")
    if "://" not in url:
        url = f"http://{url}"
    if _is_railway() and ("localhost" in url or "127.0.0.1" in url):
        raise ValueError(
            "CHATTY_REST_URL must point at the chatty-rest Railway service "
            "(not localhost). Use the private URL "
            "(http://<rest-service>.railway.internal:8080) or the public https URL."
        )
    parsed = urlparse(url)
    if (
        parsed.hostname
        and parsed.hostname.endswith(".railway.internal")
        and parsed.port is None
    ):
        url = urlunparse(parsed._replace(netloc=f"{parsed.hostname}:8080"))
    return url


def _project_root() -> Path:
    return Path(__file__).resolve().parents[2]


def _load_env_file() -> None:
    for env_path in (_project_root() / ".env", Path("/app/.env"), Path.cwd() / ".env"):
        if env_path.is_file():
            load_dotenv(env_path)
            return
    load_dotenv()


def _default_locales_dir() -> Path:
    if env_value := os.getenv("LOCALES_DIR"):
        return Path(env_value.strip())
    for candidate in (_project_root() / "locales", Path("/app/locales"), Path.cwd() / "locales"):
        if candidate.is_dir():
            return candidate
    return _project_root() / "locales"


@dataclass(frozen=True)
class Settings:
    telegram_bot_token: str
    chatty_rest_url: str
    chatty_rest_api_token: str
    locales_dir: Path
    admin_telegram_ids: frozenset[int]
    telegram_mode: str = "polling"
    webhook_url: str = ""
    webhook_path: str = "/webhook"
    webhook_secret: str = ""
    webhook_listen_host: str = "0.0.0.0"
    webhook_port: int = 8081

    @classmethod
    def from_env(cls) -> Settings:
        _load_env_file()
        token = _env_str("TELEGRAM_BOT_TOKEN")
        rest_url = _resolve_rest_url(
            _env_str("CHATTY_REST_URL", "http://localhost:8080")
        )
        rest_token = _env_str("TELEGRAM_REST_API_TOKEN") or _env_str("CHATTY_REST_API_TOKEN")
        if not token:
            raise ValueError("TELEGRAM_BOT_TOKEN is required")
        if not rest_token:
            raise ValueError("TELEGRAM_REST_API_TOKEN or CHATTY_REST_API_TOKEN is required")
        mode = _env_str("TELEGRAM_MODE", "polling").lower()
        if mode not in {"polling", "webhook"}:
            raise ValueError("TELEGRAM_MODE must be polling or webhook")
        webhook_url = _env_str("WEBHOOK_URL").rstrip("/")
        webhook_path = _normalize_webhook_path(_env_str("WEBHOOK_PATH", "/webhook"))
        if mode == "webhook" and not webhook_url:
            raise ValueError("WEBHOOK_URL is required when TELEGRAM_MODE=webhook")
        return cls(
            telegram_bot_token=token,
            chatty_rest_url=rest_url,
            chatty_rest_api_token=rest_token,
            locales_dir=_default_locales_dir(),
            admin_telegram_ids=frozenset(),
            telegram_mode=mode,
            webhook_url=webhook_url,
            webhook_path=webhook_path,
            webhook_secret=_env_str("WEBHOOK_SECRET"),
            webhook_listen_host=_env_str("WEBHOOK_LISTEN_HOST", "0.0.0.0"),
            webhook_port=int(_env_str("WEBHOOK_PORT", "8081") or "8081"),
        )
