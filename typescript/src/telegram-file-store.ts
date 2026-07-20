export type TelegramFileStore = {
  download(token: string, filePath: string): Promise<Uint8Array>;
};

export function createTelegramCdnFileStore(
  fetchImpl: typeof fetch = fetch,
): TelegramFileStore {
  return {
    async download(token, filePath) {
      const response = await fetchImpl(
        `https://api.telegram.org/file/bot${token}/${filePath}`,
      );
      if (!response.ok) {
        throw new Error(`Telegram voice download failed with ${response.status}`);
      }
      return new Uint8Array(await response.arrayBuffer());
    },
  };
}

export function createFixtureFileStore(bytes: Uint8Array): TelegramFileStore {
  return {
    async download() {
      return bytes;
    },
  };
}
