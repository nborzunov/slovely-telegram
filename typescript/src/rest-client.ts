import type { components, paths } from "./generated/api.js";
import {
  accessInfoSchema,
  featureDecisionSchema,
  howToSayResponseSchema,
  messageResponseSchema,
  userSettingsSchema,
  type AccessInfo,
  type FeatureDecision,
  type HowToSayResponse,
  type MessageResponse,
  type UserSettings,
} from "./models.js";

type HttpMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
type SettingsPatch = components["schemas"]["SettingsPatch"];

export class RestClientError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly body: unknown,
  ) {
    super(message);
    this.name = "RestClientError";
  }
}

export class RestClient {
  constructor(
    private readonly baseUrl: string,
    private readonly token: string,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  async request<Path extends keyof paths, Result>(
    method: HttpMethod,
    path: Path,
    options: { query?: URLSearchParams; body?: unknown; headers?: Record<string, string> } = {},
  ): Promise<Result> {
    const url = new URL(String(path), `${this.baseUrl}/`);
    if (options.query) url.search = options.query.toString();
    const headers = new Headers(options.headers);
    headers.set("Authorization", `Bearer ${this.token}`);
    if (options.body !== undefined) headers.set("Content-Type", "application/json");
    const response = await this.fetchImpl(url, {
      method,
      headers,
      ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
    });
    if (!response.ok) {
      const body = await response.json().catch(() => response.text());
      throw new RestClientError(
        `REST request failed with ${response.status}`,
        response.status,
        body,
      );
    }
    if (response.status === 204) return undefined as Result;
    return (await response.json()) as Result;
  }

  async telegramServiceUpsert(
    telegramId: number,
    identity: { username?: string; firstName?: string },
  ): Promise<number> {
    const result = await this.request<"/v1/auth/telegram-service", { user_id: number }>(
      "POST",
      "/v1/auth/telegram-service",
      {
        body: {
          telegram_id: telegramId,
          username: identity.username ?? null,
          first_name: identity.firstName ?? null,
        },
      },
    );
    return result.user_id;
  }

  async checkAccess(userId: number, billable = false): Promise<AccessInfo> {
    const path = "/v1/users/{user_id}/access";
    const query = new URLSearchParams({ check: billable ? "billable" : "general" });
    const data = await this.dynamicRequest("GET", path.replace("{user_id}", String(userId)), {
      query,
    });
    return accessInfoSchema.parse(data);
  }

  async getSettings(userId: number): Promise<UserSettings> {
    return userSettingsSchema.parse(
      await this.dynamicRequest("GET", `/v1/users/${userId}/settings`),
    );
  }

  async patchSettings(userId: number, fields: SettingsPatch): Promise<UserSettings> {
    return userSettingsSchema.parse(
      await this.dynamicRequest("PATCH", `/v1/users/${userId}/settings`, { body: fields }),
    );
  }

  async resetConversation(userId: number): Promise<UserSettings> {
    return userSettingsSchema.parse(
      await this.dynamicRequest("POST", `/v1/users/${userId}/settings/reset-conversation`),
    );
  }

  async assertCanPractice(userId: number): Promise<void> {
    await this.dynamicRequest("GET", `/v1/users/${userId}/practice-eligibility`);
  }

  async processMessage(
    userId: number,
    text: string,
    correctionMode: string,
    options: { inputSource?: "text" | "voice"; sttMs?: number; requestId?: string } = {},
  ): Promise<MessageResponse> {
    const query = new URLSearchParams({ user_id: String(userId) });
    const data = await this.dynamicRequest("POST", "/v1/messages", {
      query,
      body: {
        text,
        correction_mode: correctionMode,
        input_source: options.inputSource ?? "text",
        stt_ms: options.sttMs ?? null,
        record_usage: true,
        request_id: options.requestId ?? null,
      },
    });
    return messageResponseSchema.parse(data);
  }

  async generateOpener(userId: number): Promise<MessageResponse> {
    return messageResponseSchema.parse(
      await this.dynamicRequest("POST", "/v1/messages/opener", {
        query: new URLSearchParams({ user_id: String(userId) }),
      }),
    );
  }

  async howToSay(userId: number, text: string): Promise<HowToSayResponse> {
    return howToSayResponseSchema.parse(
      await this.dynamicRequest("POST", "/v1/how-to-say", {
        query: new URLSearchParams({ user_id: String(userId) }),
        body: { text },
      }),
    );
  }

  async transcribeVoice(
    userId: number,
    audio: Uint8Array,
    metadata: { chatId: number; messageId: number; voiceFileId: string },
  ): Promise<{ text: string; latencyMs: number }> {
    const url = new URL("/v1/voice/transcribe", `${this.baseUrl}/`);
    url.search = new URLSearchParams({
      user_id: String(userId),
      chat_id: String(metadata.chatId),
      message_id: String(metadata.messageId),
      voice_file_id: metadata.voiceFileId,
    }).toString();
    const form = new FormData();
    form.set("file", new Blob([audio], { type: "audio/ogg" }), "voice.ogg");
    const response = await this.fetchImpl(url, {
      method: "POST",
      headers: { Authorization: `Bearer ${this.token}` },
      body: form,
    });
    if (!response.ok)
      throw new RestClientError(
        "Voice transcription failed",
        response.status,
        await response.text(),
      );
    const data = (await response.json()) as { text: string; latency_ms: number };
    return { text: data.text, latencyMs: data.latency_ms };
  }

  async putVoiceReplyTranscription(chatId: number, messageId: number, text: string): Promise<void> {
    await this.dynamicRequest("PUT", `/v1/voice-replies/${chatId}/${messageId}/transcription`, {
      body: { text, ttl_seconds: 86_400 },
    });
  }

  async getVoiceReplyTranscription(chatId: number, messageId: number): Promise<string | null> {
    const data = (await this.dynamicRequest(
      "GET",
      `/v1/voice-replies/${chatId}/${messageId}/transcription`,
    )) as { text?: string | null };
    return data.text ?? null;
  }

  async createSttReport(
    userId: number,
    chatId: number,
    messageId: number,
    transcriptText: string,
    voiceFileId: string,
  ): Promise<void> {
    await this.dynamicRequest("POST", "/v1/stt-reports", {
      body: {
        user_id: userId,
        chat_id: chatId,
        message_id: messageId,
        transcript_text: transcriptText,
        voice_file_id: voiceFileId,
      },
    });
  }

  async getPendingDailyPhrases(): Promise<Array<Record<string, unknown>>> {
    const payload = (await this.dynamicRequest(
      "GET",
      "/v1/admin/phrase-of-the-day/pending-broadcast",
    )) as { deliveries?: Array<Record<string, unknown>> } | null;
    return payload?.deliveries ?? [];
  }

  /** @deprecated Use getPendingDailyPhrases */
  async getPendingPhraseBroadcast(): Promise<Record<string, unknown> | null> {
    const deliveries = await this.getPendingDailyPhrases();
    return deliveries[0] ?? null;
  }

  async markDailyPhraseDelivered(phraseId: number): Promise<void> {
    await this.dynamicRequest("POST", `/v1/admin/phrase-of-the-day/${phraseId}/mark-broadcasted`);
  }

  /** @deprecated Use markDailyPhraseDelivered */
  async markPhraseBroadcasted(phraseId: number): Promise<void> {
    await this.markDailyPhraseDelivered(phraseId);
  }

  async getAllTelegramIds(): Promise<number[]> {
    return (await this.dynamicRequest("GET", "/v1/users/telegram-ids")) as number[];
  }

  async sendPhraseFeedback(
    userId: number,
    phraseId: number,
    action: "more_like_this" | "not_for_me",
  ): Promise<void> {
    await this.dynamicRequest("POST", "/v1/telegram/callback-query/phrase-feedback", {
      body: { user_id: userId, phrase_id: phraseId, action },
    });
  }

  async evaluateFeature(userId: number, featureKey: string): Promise<FeatureDecision> {
    return featureDecisionSchema.parse(
      await this.dynamicRequest("GET", `/v1/features/${featureKey}/evaluate`, {
        query: new URLSearchParams({ user_id: String(userId) }),
      }),
    );
  }

  async recordFeatureExposure(
    userId: number,
    featureKey: string,
    surface: string,
    metadata: Record<string, unknown> = {},
  ): Promise<FeatureDecision> {
    const data = (await this.dynamicRequest("POST", `/v1/features/${featureKey}/exposures`, {
      body: { user_id: userId, surface, metadata },
    })) as { decision: unknown };
    return featureDecisionSchema.parse(data.decision);
  }

  async createAnalyticsEvent(eventName: string, userId?: number): Promise<number> {
    const data = (await this.dynamicRequest("POST", "/v1/analytics/events", {
      body: {
        event_name: eventName,
        source_service: "slovely-telegram",
        user_id: userId ?? null,
        metadata: {},
      },
    })) as { id: number };
    return data.id;
  }

  private async dynamicRequest(
    method: HttpMethod,
    path: string,
    options: { query?: URLSearchParams; body?: unknown } = {},
  ): Promise<unknown> {
    const url = new URL(path, `${this.baseUrl}/`);
    if (options.query) url.search = options.query.toString();
    const headers = new Headers({ Authorization: `Bearer ${this.token}` });
    if (options.body !== undefined) headers.set("Content-Type", "application/json");
    const response = await this.fetchImpl(url, {
      method,
      headers,
      ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
    });
    if (!response.ok) {
      const body: unknown = await response.json().catch(() => response.text());
      throw new RestClientError(
        `REST request failed with ${response.status}`,
        response.status,
        body,
      );
    }
    if (response.status === 204) return undefined;
    return response.json();
  }
}
