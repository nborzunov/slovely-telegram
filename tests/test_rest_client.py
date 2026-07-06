from __future__ import annotations

import pytest

from chatty_telegram.client.rest import RestApiError


def test_rest_api_error_fields() -> None:
    err = RestApiError(403, "rate_limit")
    assert err.status_code == 403
    assert err.detail == "rate_limit"
    assert str(err) == "rate_limit"


@pytest.mark.asyncio
async def test_rest_client_check_access(monkeypatch) -> None:
    from chatty_telegram.client.rest import RestClient
    from chatty_telegram.config import Settings
    from pathlib import Path

    settings = Settings(
        telegram_bot_token="t",
        chatty_rest_url="http://rest.test",
        chatty_rest_api_token="secret",
        locales_dir=Path("/tmp"),
        admin_telegram_ids=frozenset(),
    )
    client = RestClient(settings)

    async def fake_request(method: str, path: str, **kwargs):
        assert method == "GET"
        assert path == "/v1/users/99/access?check=general"
        return {
            "allowed": True,
            "reason": "ok",
            "reset_at": None,
            "limit_window": None,
            "maintenance_message": "down",
            "rate_limit_short_count": 50,
            "rate_limit_short_hours": 12,
            "rate_limit_long_count": 250,
            "rate_limit_long_days": 7,
        }

    monkeypatch.setattr(client, "_request", fake_request)
    result = await client.check_access(99)
    assert result.allowed is True
