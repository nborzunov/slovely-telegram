from __future__ import annotations

import os

import pytest

from chatty_telegram.config import Settings


def test_webhook_mode_requires_public_url(monkeypatch) -> None:
    monkeypatch.setenv("TELEGRAM_BOT_TOKEN", "token")
    monkeypatch.setenv("CHATTY_REST_API_TOKEN", "rest")
    monkeypatch.setenv("CHATTY_REST_URL", "http://localhost:8080")
    monkeypatch.setenv("TELEGRAM_MODE", "webhook")
    monkeypatch.delenv("WEBHOOK_URL", raising=False)
    with pytest.raises(ValueError, match="WEBHOOK_URL"):
        Settings.from_env()


def test_webhook_settings_loaded(monkeypatch) -> None:
    monkeypatch.setenv("TELEGRAM_BOT_TOKEN", "token")
    monkeypatch.setenv("CHATTY_REST_API_TOKEN", "rest")
    monkeypatch.setenv("CHATTY_REST_URL", "http://localhost:8080")
    monkeypatch.setenv("TELEGRAM_MODE", "webhook")
    monkeypatch.setenv("WEBHOOK_URL", "https://bot.example.com")
    monkeypatch.setenv("WEBHOOK_PATH", "telegram/webhook")
    monkeypatch.setenv("WEBHOOK_SECRET", "secret")
    settings = Settings.from_env()
    assert settings.telegram_mode == "webhook"
    assert settings.webhook_url == "https://bot.example.com"
    assert settings.webhook_path == "/telegram/webhook"
    assert settings.webhook_secret == "secret"
