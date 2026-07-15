from __future__ import annotations

import base64
import logging
from typing import Any

import httpx
from pydantic import BaseModel, Field

from chatty_telegram.config import Settings
from chatty_telegram.models import (
    AccessCheckResult,
    CorrectionResult,
    IntegrationErrorDetail,
    MessageResponse,
    PipelineTimings,
    UserRecord,
    UserSettings,
)

logger = logging.getLogger(__name__)


class RestApiError(Exception):
    def __init__(self, status_code: int, detail: str) -> None:
        super().__init__(detail)
        self.status_code = status_code
        self.detail = detail


class AccessInfo(AccessCheckResult):
    maintenance_message: str = ""
    rate_limit_short_count: int = 50
    rate_limit_short_hours: float = 12.0
    rate_limit_long_count: int = 250
    rate_limit_long_days: float = 7.0


class FeatureDecision(BaseModel):
    feature_key: str
    enabled: bool
    variant_key: str | None = None
    experiment_key: str | None = None
    assignment_id: int | None = None
    experiment_assignment_id: int | None = None
    reason: str
    bucket: int | None = None
    tracking_context: dict[str, Any] = Field(default_factory=dict)


class RestClient:
    def __init__(self, settings: Settings) -> None:
        self._settings = settings
        self._admin_ids: frozenset[int] = frozenset()

    @property
    def admin_telegram_ids(self) -> frozenset[int]:
        return self._admin_ids

    def _headers(self) -> dict[str, str]:
        return {"Authorization": f"Bearer {self._settings.chatty_rest_api_token}"}

    async def _request(self, method: str, path: str, *, timeout: float | None = None, **kwargs: Any) -> Any:
        url = f"{self._settings.chatty_rest_url}{path}"
        client_timeout = timeout if timeout is not None else 120.0
        async with httpx.AsyncClient(timeout=client_timeout) as client:
            response = await client.request(method, url, headers=self._headers(), **kwargs)
        if response.status_code >= 400:
            detail = response.text
            try:
                detail = response.json().get("detail", detail)
            except Exception:  # noqa: BLE001
                pass
            raise RestApiError(response.status_code, str(detail))
        if response.status_code == 204 or not response.content:
            return None
        return response.json()

    async def load_bot_meta(self) -> None:
        data = await self._request("GET", "/v1/bot/meta")
        self._admin_ids = frozenset(data.get("admin_telegram_ids", []))

    async def telegram_service_upsert(
        self, telegram_id: int, *, username: str | None, first_name: str | None
    ) -> int:
        data = await self._request(
            "POST",
            "/v1/auth/telegram-service",
            json={
                "telegram_id": telegram_id,
                "username": username,
                "first_name": first_name,
            },
        )
        return int(data["user_id"])

    async def check_access(self, user_id: int, *, billable: bool = False) -> AccessInfo:
        check = "billable" if billable else "general"
        data = await self._request("GET", f"/v1/users/{user_id}/access?check={check}")
        return AccessInfo.model_validate(data)

    async def get_settings(self, user_id: int) -> UserSettings:
        data = await self._request("GET", f"/v1/users/{user_id}/settings")
        return UserSettings.model_validate(data)

    async def patch_settings(self, user_id: int, **fields: Any) -> UserSettings:
        payload = {k: v for k, v in fields.items() if v is not None}
        data = await self._request(
            "PATCH", f"/v1/users/{user_id}/settings", json=payload
        )
        return UserSettings.model_validate(data)

    async def reset_conversation(self, user_id: int) -> UserSettings:
        data = await self._request(
            "POST", f"/v1/users/{user_id}/settings/reset-conversation"
        )
        return UserSettings.model_validate(data)

    async def process_message(
        self,
        user_id: int,
        text: str,
        correction_mode: str,
        *,
        input_source: str = "text",
        stt_ms: int | None = None,
        request_id: str | None = None,
        idempotency_key: str | None = None,
        caller_timeout_ms: int | None = None,
    ) -> MessageResponse:
        import os
        if caller_timeout_ms is None:
            caller_timeout_ms = int(os.getenv("PRACTICE_TURN_TIMEOUT_MS", "45000"))
        
        http_timeout = (caller_timeout_ms / 1000.0) + 5.0

        data = await self._request(
            "POST",
            f"/v1/messages?user_id={user_id}",
            json={
                "text": text,
                "correction_mode": correction_mode,
                "input_source": input_source,
                "stt_ms": stt_ms,
                "record_usage": True,
                "request_id": request_id,
                "idempotency_key": idempotency_key,
                "caller_timeout_ms": caller_timeout_ms,
            },
            timeout=http_timeout,
        )
        audio = None
        if data.get("reply_audio_base64"):
            audio = base64.b64decode(data["reply_audio_base64"])
        return MessageResponse(
            correction=(
                CorrectionResult.model_validate(data["correction"])
                if data.get("correction")
                else None
            ),
            reply=data.get("reply", ""),
            reply_audio=audio,
            tts_failed=data.get("tts_failed", False),
            timings=PipelineTimings.model_validate(data.get("timings", {})),
            integration_errors=[
                IntegrationErrorDetail.model_validate(e)
                for e in data.get("integration_errors", [])
            ],
        )

    async def generate_opener(self, user_id: int) -> MessageResponse:
        data = await self._request("POST", f"/v1/messages/opener?user_id={user_id}")
        audio = None
        if data.get("reply_audio_base64"):
            audio = base64.b64decode(data["reply_audio_base64"])
        return MessageResponse(
            reply=data.get("reply", ""),
            reply_audio=audio,
            tts_failed=data.get("tts_failed", False),
            timings=PipelineTimings.model_validate(data.get("timings", {})),
            integration_errors=[
                IntegrationErrorDetail.model_validate(e)
                for e in data.get("integration_errors", [])
            ],
        )

    async def transcribe_voice(
        self,
        user_id: int,
        audio_bytes: bytes,
        *,
        chat_id: int,
        message_id: int,
        voice_file_id: str,
    ) -> tuple[str, int]:
        async with httpx.AsyncClient(timeout=120.0) as client:
            response = await client.post(
                f"{self._settings.chatty_rest_url}/v1/voice/transcribe",
                headers=self._headers(),
                params={
                    "user_id": user_id,
                    "chat_id": chat_id,
                    "message_id": message_id,
                    "voice_file_id": voice_file_id,
                },
                files={"file": ("voice.ogg", audio_bytes, "audio/ogg")},
            )
        if response.status_code >= 400:
            raise RestApiError(response.status_code, response.text)
        data = response.json()
        return data["text"], int(data["latency_ms"])

    async def put_voice_reply_transcription(
        self, chat_id: int, message_id: int, text: str
    ) -> None:
        await self._request(
            "PUT",
            f"/v1/voice-replies/{chat_id}/{message_id}/transcription",
            json={"text": text, "ttl_seconds": 86400},
        )

    async def get_voice_reply_transcription(
        self, chat_id: int, message_id: int
    ) -> str | None:
        data = await self._request(
            "GET", f"/v1/voice-replies/{chat_id}/{message_id}/transcription"
        )
        return data.get("text")

    async def create_stt_report(
        self,
        user_id: int,
        chat_id: int,
        message_id: int,
        transcript_text: str,
        voice_file_id: str,
    ) -> bool:
        try:
            await self._request(
                "POST",
                "/v1/stt-reports",
                json={
                    "user_id": user_id,
                    "chat_id": chat_id,
                    "message_id": message_id,
                    "transcript_text": transcript_text,
                    "voice_file_id": voice_file_id,
                },
            )
            return True
        except RestApiError as exc:
            if exc.status_code == 409:
                return False
            raise

    async def evaluate_feature(self, user_id: int, feature_key: str) -> FeatureDecision:
        data = await self._request(
            "GET",
            f"/v1/features/{feature_key}/evaluate",
            params={"user_id": user_id},
        )
        return FeatureDecision.model_validate(data)

    async def record_feature_exposure(
        self,
        user_id: int,
        feature_key: str,
        *,
        request_id: str | None = None,
        surface: str = "bot",
        metadata: dict[str, Any] | None = None,
    ) -> FeatureDecision:
        data = await self._request(
            "POST",
            f"/v1/features/{feature_key}/exposures",
            json={
                "user_id": user_id,
                "request_id": request_id,
                "surface": surface,
                "metadata": metadata or {},
            },
        )
        return FeatureDecision.model_validate(data["decision"])

    async def create_analytics_event(
        self,
        *,
        event_name: str,
        source_service: str = "chatty-telegram",
        user_id: int | None = None,
        request_id: str | None = None,
        feature_key: str | None = None,
        experiment_key: str | None = None,
        variant_key: str | None = None,
        assignment_id: int | None = None,
        metadata: dict[str, Any] | None = None,
    ) -> int:
        data = await self._request(
            "POST",
            "/v1/analytics/events",
            json={
                "event_name": event_name,
                "source_service": source_service,
                "user_id": user_id,
                "request_id": request_id,
                "feature_key": feature_key,
                "experiment_key": experiment_key,
                "variant_key": variant_key,
                "assignment_id": assignment_id,
                "metadata": metadata or {},
            },
        )
        return int(data["id"])

    async def get_pending_phrase_broadcast(self) -> "PhraseOfTheDayResponse | None":
        from chatty_telegram.models import PhraseOfTheDayResponse
        data = await self._request("GET", "/v1/admin/phrase-of-the-day/pending-broadcast")
        return PhraseOfTheDayResponse(**data) if data else None

    async def mark_phrase_broadcasted(self, phrase_id: int) -> None:
        await self._request("POST", f"/v1/admin/phrase-of-the-day/{phrase_id}/mark-broadcasted")

    async def get_all_telegram_ids(self) -> list[int]:
        return await self._request("GET", "/v1/users/telegram-ids")

    async def send_phrase_feedback(self, phrase_id: int, action: str) -> None:
        await self._request("POST", "/v1/telegram/callback-query/phrase-feedback", json={
            "phrase_id": phrase_id,
            "action": action
        })
