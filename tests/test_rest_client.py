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


@pytest.mark.asyncio
async def test_rest_client_feature_decision_and_exposure(monkeypatch) -> None:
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
    calls: list[tuple[str, str]] = []

    async def fake_request(method: str, path: str, **kwargs):
        calls.append((method, path))
        if path == "/v1/features/new-onboarding/evaluate":
            assert kwargs["params"] == {"user_id": 99}
            return {
                "feature_key": "new-onboarding",
                "enabled": True,
                "variant_key": "on",
                "experiment_key": None,
                "assignment_id": 10,
                "experiment_assignment_id": None,
                "reason": "rollout",
                "bucket": 1,
                "tracking_context": {},
            }
        if path == "/v1/features/new-onboarding/exposures":
            assert kwargs["json"]["user_id"] == 99
            return {
                "exposure_id": 1,
                "decision": {
                    "feature_key": "new-onboarding",
                    "enabled": True,
                    "variant_key": "on",
                    "experiment_key": None,
                    "assignment_id": 10,
                    "experiment_assignment_id": None,
                    "reason": "rollout",
                    "bucket": 1,
                    "tracking_context": {},
                },
            }
        raise AssertionError(path)

    monkeypatch.setattr(client, "_request", fake_request)

    decision = await client.evaluate_feature(99, "new-onboarding")
    exposed = await client.record_feature_exposure(99, "new-onboarding")

    assert decision.enabled is True
    assert exposed.variant_key == "on"
    assert calls == [
        ("GET", "/v1/features/new-onboarding/evaluate"),
        ("POST", "/v1/features/new-onboarding/exposures"),
    ]


@pytest.mark.asyncio
async def test_rest_client_create_analytics_event(monkeypatch) -> None:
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
        assert method == "POST"
        assert path == "/v1/analytics/events"
        assert kwargs["json"]["event_name"] == "feature.exposed"
        return {"id": 42, "status": "ok"}

    monkeypatch.setattr(client, "_request", fake_request)

    event_id = await client.create_analytics_event(
        event_name="feature.exposed",
        user_id=99,
        feature_key="new-onboarding",
        metadata={"enabled": True, "surface": "bot"},
    )

    assert event_id == 42


@pytest.mark.asyncio
async def test_rest_client_process_message_sends_idempotency(monkeypatch) -> None:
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
        assert method == "POST"
        assert path == "/v1/messages?user_id=99"
        payload = kwargs["json"]
        assert payload["request_id"] == "telegram:1:2:text"
        assert payload["idempotency_key"] == "telegram:1:2:text"
        return {
            "reply": "Zdravo!",
            "correction": None,
            "timings": {},
            "integration_errors": [],
        }

    monkeypatch.setattr(client, "_request", fake_request)

    response = await client.process_message(
        99,
        "zdravo",
        "auto",
        request_id="telegram:1:2:text",
        idempotency_key="telegram:1:2:text",
    )

    assert response.reply == "Zdravo!"


@pytest.mark.asyncio
async def test_rest_client_telegram_service_upsert(monkeypatch) -> None:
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
        assert method == "POST"
        assert path == "/v1/auth/telegram-service"
        payload = kwargs["json"]
        assert payload["telegram_id"] == 12345
        assert payload["username"] == "username"
        assert payload["first_name"] == "FirstName"
        return {"user_id": 42}

    monkeypatch.setattr(client, "_request", fake_request)

    user_id = await client.telegram_service_upsert(
        12345,
        username="username",
        first_name="FirstName",
    )
    assert user_id == 42
