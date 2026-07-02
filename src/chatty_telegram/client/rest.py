from __future__ import annotations

import base64
import logging
from typing import Any

import httpx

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


class RestClient:
    def __init__(self, settings: Settings) -> None:
        self._settings = settings
        self._admin_ids: frozenset[int] = frozenset()

    @property
    def admin_telegram_ids(self) -> frozenset[int]:
        return self._admin_ids

    def _headers(self) -> dict[str, str]:
        return {"Authorization": f"Bearer {self._settings.chatty_rest_api_token}"}

    async def _request(self, method: str, path: str, **kwargs: Any) -> Any:
        url = f"{self._settings.chatty_rest_url}{path}"
        async with httpx.AsyncClient(timeout=120.0) as client:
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

    async def upsert_user(
        self, user_id: int, *, username: str | None, first_name: str | None
    ) -> UserRecord:
        data = await self._request(
            "POST",
            f"/v1/users/{user_id}/upsert",
            json={"username": username, "first_name": first_name},
        )
        return UserRecord.model_validate(data)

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
    ) -> MessageResponse:
        data = await self._request(
            "POST",
            f"/v1/messages?user_id={user_id}",
            json={
                "text": text,
                "correction_mode": correction_mode,
                "input_source": input_source,
                "stt_ms": stt_ms,
                "record_usage": True,
            },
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
