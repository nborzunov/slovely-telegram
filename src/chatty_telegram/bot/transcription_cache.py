from __future__ import annotations

from chatty_telegram.client.rest import RestClient


class TranscriptionCache:
    def __init__(self, rest: RestClient) -> None:
        self._rest = rest

    async def put(self, chat_id: int, message_id: int, text: str) -> None:
        await self._rest.put_voice_reply_transcription(chat_id, message_id, text)

    async def get(self, chat_id: int, message_id: int) -> str | None:
        return await self._rest.get_voice_reply_transcription(chat_id, message_id)
