import { describe, expect, it, vi } from "vitest";

import {
  createFixtureFileStore,
  createTelegramCdnFileStore,
} from "../src/telegram-file-store.js";

describe("TelegramFileStore", () => {
  it("fixture adapter returns the provided bytes", async () => {
    const bytes = new Uint8Array([1, 2, 3]);
    await expect(createFixtureFileStore(bytes).download("token", "path")).resolves.toEqual(bytes);
  });

  it("CDN adapter fetches api.telegram.org file URLs", async () => {
    const fetchImpl = vi.fn().mockResolvedValue({
      ok: true,
      arrayBuffer: async () => new Uint8Array([9]).buffer,
    });
    const store = createTelegramCdnFileStore(fetchImpl as unknown as typeof fetch);
    await expect(store.download("tok", "voice/a.oga")).resolves.toEqual(new Uint8Array([9]));
    expect(fetchImpl).toHaveBeenCalledWith("https://api.telegram.org/file/bottok/voice/a.oga");
  });
});
