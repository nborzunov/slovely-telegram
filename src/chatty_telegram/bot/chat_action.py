from __future__ import annotations

import asyncio
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from telegram import Chat
from telegram.constants import ChatAction

_KEEPALIVE_INTERVAL_SECONDS = 4.0


@asynccontextmanager
async def keep_chat_action(chat: Chat, action: ChatAction) -> AsyncIterator[None]:
    stop = asyncio.Event()

    async def _refresh_loop() -> None:
        while not stop.is_set():
            try:
                await asyncio.wait_for(stop.wait(), timeout=_KEEPALIVE_INTERVAL_SECONDS)
            except TimeoutError:
                if stop.is_set():
                    break
                try:
                    await chat.send_action(action)
                except Exception:  # noqa: BLE001
                    return

    await chat.send_action(action)
    task = asyncio.create_task(_refresh_loop())
    try:
        yield
    finally:
        stop.set()
        task.cancel()
        try:
            await task
        except asyncio.CancelledError:
            pass
