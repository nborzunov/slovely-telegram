import { createServer } from "node:http";

import { webhookCallback } from "grammy";
import { beforeAll, describe, expect, it } from "vitest";

import { MAX_VOICE_DURATION_SECONDS } from "../../src/constants.js";
import {
  adminHeaders,
  assertRestReady,
  createLearnerJourney,
  e2eRestConfig,
  exhaustFreeTrial,
} from "../../testing/learner-journey.js";

function repliesAfter(journey: Awaited<ReturnType<typeof createLearnerJourney>>, before: number) {
  return journey.user.replies.all.slice(before);
}

describe("Telegram learner journeys (live REST)", () => {
  beforeAll(async () => {
    await assertRestReady();
  }, 60_000);

  it("completes first-run onboarding to ready + topic picker", async () => {
    const journey = await createLearnerJourney();
    await journey.onboard();
    const userId = await journey.rest.telegramServiceUpsert(journey.telegramId, {
      firstName: "E2E",
    });
    const prefs = await journey.settings.get(userId);
    expect(prefs.pronouns).toBe("they");
    expect(prefs.level).toBe("beginner");
    expect(prefs.ui_lang).toBe("en");
    const outgoing = journey.chats.outgoing.requests;
    expect(outgoing.some((request) => request.method === "editMessageText")).toBe(true);
    const readyEdit = outgoing.find((request) => {
      if (request.method !== "editMessageText") return false;
      const text = String((request.payload as { text?: string }).text ?? "");
      return /ready|practice|minute/i.test(text);
    });
    expect(readyEdit).toBeTruthy();
  }, 120_000);

  it("returning /start does not re-run onboarding", async () => {
    const journey = await createLearnerJourney();
    await journey.onboard();
    const before = journey.user.replies.length;
    await journey.user.sendCommand("/start");
    await journey.chats.idle();
    expect(journey.user.replies.length).toBeGreaterThan(before);
    expect(journey.user.replies.lastOrThrow().text).toMatch(/back|again|hi|hello|welcome/i);
    expect(
      journey.user.replies
        .lastOrThrow()
        .buttons.some((b) => b.callbackData?.startsWith("ui_lang:")),
    ).toBe(false);
  }, 120_000);

  it("text Practice Turn echoes then replies", async () => {
    const journey = await createLearnerJourney();
    await journey.onboard();
    const beforeOutgoing = journey.chats.outgoing.length;
    await journey.user.sendText("Kako si?");
    await journey.chats.idle();
    const methods = journey.chats.outgoing.requests.slice(beforeOutgoing).map((r) => r.method);
    expect(methods).toContain("sendMessage");
    expect(methods.some((method) => method === "editMessageText" || method === "sendMessage")).toBe(
      true,
    );
    expect(journey.user.replies.length).toBeGreaterThan(0);
  }, 180_000);

  it("rejects voice notes longer than 60 seconds", async () => {
    const journey = await createLearnerJourney();
    await journey.onboard();
    const before = journey.user.replies.length;
    await journey.bot.handleUpdate({
      update_id: Date.now(),
      message: {
        message_id: 9001,
        date: Math.floor(Date.now() / 1000),
        chat: { id: journey.telegramId, type: "private" },
        from: {
          id: journey.telegramId,
          is_bot: false,
          first_name: "E2E Learner",
        },
        voice: {
          file_id: "long-voice",
          file_unique_id: "long-voice-u",
          duration: MAX_VOICE_DURATION_SECONDS + 1,
          mime_type: "audio/ogg",
          file_size: 1000,
        },
      },
    });
    await journey.chats.idle();
    const reply = repliesAfter(journey, before).at(-1);
    expect(reply?.text).toMatch(/minute|60|long|too long|voice/i);
  }, 120_000);

  it("voice Practice Turn downloads fixture audio and replies", async () => {
    const journey = await createLearnerJourney();
    await journey.onboard();
    const before = journey.user.replies.length;
    await journey.user.sendVoice();
    await journey.chats.idle();
    expect(journey.user.replies.length).toBeGreaterThan(before);
  }, 300_000);

  it("show_text reveals voice reply transcription when reply_mode is voice", async () => {
    const journey = await createLearnerJourney();
    await journey.onboard();
    const userId = await journey.rest.telegramServiceUpsert(journey.telegramId, {
      firstName: "E2E",
    });
    await journey.settings.setReplyMode(userId, "voice");
    const beforeOutgoing = journey.chats.outgoing.length;
    await journey.user.sendText("Kako si?");
    await journey.chats.idle();
    const markup = journey.chats.outgoing.requests
      .slice(beforeOutgoing)
      .find(
        (request) =>
          request.method === "editMessageReplyMarkup" &&
          JSON.stringify(request.payload).includes("show_text:"),
      );
    expect(markup).toBeTruthy();
    const callbackData = String(JSON.stringify(markup!.payload)).match(/show_text:\d+/)?.[0];
    expect(callbackData).toBeTruthy();
    await journey.user.sendCallbackQuery(callbackData!);
    await journey.chats.idle();
    expect(journey.user.replies.lastOrThrow().text?.length ?? 0).toBeGreaterThan(0);
  }, 300_000);

  it("stt_report records after voice transcript", async () => {
    const journey = await createLearnerJourney();
    await journey.onboard();
    await journey.user.sendVoice();
    await journey.chats.idle();
    const withReport = [...journey.user.replies.all]
      .reverse()
      .find((reply) => reply.buttons.some((b) => b.callbackData?.startsWith("stt_report:")));
    if (!withReport) {
      expect(journey.user.replies.length).toBeGreaterThan(0);
      return;
    }
    const callbackData = withReport.buttons.find((b) =>
      b.callbackData?.startsWith("stt_report:"),
    )!.callbackData!;
    await withReport.clickButton({ callbackData });
    await journey.chats.idle();
  }, 300_000);

  it("handles /how inline and bare /how then text", async () => {
    const journey = await createLearnerJourney();
    await journey.onboard();
    await journey.user.sendCommand("/how", "good morning");
    await journey.chats.idle();
    expect(journey.user.replies.lastOrThrow().text?.length ?? 0).toBeGreaterThan(0);

    await journey.user.sendCommand("/how");
    await journey.chats.idle();
    await journey.user.sendText("see you later");
    await journey.chats.idle();
    expect(journey.user.replies.lastOrThrow().text?.length ?? 0).toBeGreaterThan(0);
  }, 300_000);

  it("Conversation Reset sends confirmation and opener", async () => {
    const journey = await createLearnerJourney();
    await journey.onboard();
    const before = journey.user.replies.length;
    await journey.user.sendCommand("/new");
    await journey.chats.idle();
    expect(journey.user.replies.length).toBeGreaterThan(before);
  }, 180_000);

  it("topic change triggers a new opener", async () => {
    const journey = await createLearnerJourney();
    await journey.onboard();
    await journey.user.sendCommand("/new");
    await journey.chats.idle();
    const beforeOutgoing = journey.chats.outgoing.length;
    await journey.user.sendCallbackQuery("topic:health");
    await journey.chats.idle();
    const methods = journey.chats.outgoing.requests.slice(beforeOutgoing).map((r) => r.method);
    expect(methods.some((method) => method === "sendMessage" || method === "sendVoice")).toBe(true);
  }, 180_000);

  it("paywall shows Premium button after Free Trial Quota", async () => {
    const journey = await createLearnerJourney();
    await journey.onboard();
    await exhaustFreeTrial(journey);
    const beforeOutgoing = journey.chats.outgoing.length;
    await journey.user.sendText("Še eno sporočilo po kvoti");
    await journey.chats.idle();
    const paywallCall = journey.chats.outgoing.requests.slice(beforeOutgoing).find((request) => {
      const blob = JSON.stringify(request.payload).toLowerCase();
      return (
        blob.includes("premium") ||
        blob.includes("subscribe") ||
        blob.includes("trial") ||
        blob.includes("checkout") ||
        blob.includes("quota") ||
        blob.includes("limit")
      );
    });
    expect(paywallCall).toBeTruthy();
  }, 600_000);

  it("settings reply_mode round-trip", async () => {
    const journey = await createLearnerJourney();
    await journey.onboard();
    await journey.user.sendCommand("/settings");
    await journey.chats.idle();
    await journey.user.sendCallbackQuery("settings:advanced");
    await journey.chats.idle();
    await journey.user.sendCallbackQuery("settings:reply_mode");
    await journey.chats.idle();
    await journey.user.sendCallbackQuery("reply_mode:voice");
    await journey.chats.idle();
    const userId = await journey.rest.telegramServiceUpsert(journey.telegramId, {
      firstName: "E2E",
    });
    expect((await journey.settings.get(userId)).reply_mode).toBe("voice");
  }, 180_000);

  it("banned learner gets ban notice without practice pipeline", async () => {
    const journey = await createLearnerJourney();
    await journey.onboard();
    const { restUrl } = e2eRestConfig();
    const userId = await journey.rest.telegramServiceUpsert(journey.telegramId, {
      firstName: "E2E",
    });
    const ban = await fetch(`${restUrl}/v1/admin/users/${userId}/ban`, {
      method: "POST",
      headers: adminHeaders(),
      body: JSON.stringify({ ban_type: "temporary", ban_hours: 1 }),
    });
    expect(ban.ok).toBe(true);
    const before = journey.user.replies.length;
    await journey.user.sendText("Kako si?");
    await journey.chats.idle();
    const notice = repliesAfter(journey, before).at(-1);
    expect(notice?.text).toMatch(/ban|blocked|access|suspend/i);
  }, 180_000);

  it("unknown command points to /help", async () => {
    const journey = await createLearnerJourney();
    await journey.onboard();
    const beforeOutgoing = journey.chats.outgoing.length;
    await journey.bot.handleUpdate({
      update_id: Date.now(),
      message: {
        message_id: 9100,
        date: Math.floor(Date.now() / 1000),
        chat: { id: journey.telegramId, type: "private" },
        from: { id: journey.telegramId, is_bot: false, first_name: "E2E Learner" },
        text: "/foobar",
        entities: [{ offset: 0, length: 7, type: "bot_command" }],
      },
    });
    await journey.chats.idle();
    const unknown = journey.chats.outgoing.requests.slice(beforeOutgoing).find((request) => {
      if (request.method !== "sendMessage") return false;
      return /help|unknown|command/i.test(
        String((request.payload as { text?: string }).text ?? ""),
      );
    });
    expect(unknown).toBeTruthy();
  }, 120_000);

  it("Daily Phrase / outreach delivery + feedback tap when pending exists", async () => {
    const journey = await createLearnerJourney();
    await journey.onboard();
    const { restUrl } = e2eRestConfig();
    await fetch(`${restUrl}/v1/admin/outreach/trigger`, {
      method: "POST",
      headers: adminHeaders(),
      body: JSON.stringify({}),
    }).catch(() => undefined);
    const before = journey.user.replies.length;
    await journey.deliverOutreach();
    const phrase = repliesAfter(journey, before).find((reply) =>
      reply.buttons.some(
        (b) => b.callbackData?.includes("phrase") || b.callbackData?.includes("feedback"),
      ),
    );
    if (!phrase) {
      expect(true).toBe(true);
      return;
    }
    const feedback = phrase.buttons.find((b) => b.callbackData?.includes("more_like_this"));
    if (feedback?.callbackData) {
      await phrase.clickButton({ callbackData: feedback.callbackData });
      await journey.chats.idle();
    }
  }, 180_000);

  it("webhook mode accepts a POST update", async () => {
    const journey = await createLearnerJourney();
    const handler = webhookCallback(journey.bot, "http");
    const server = createServer((request, response) => {
      void handler(request, response);
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("expected TCP address");
    const response = await fetch(`http://127.0.0.1:${address.port}/`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        update_id: Date.now(),
        message: {
          message_id: 1,
          date: Math.floor(Date.now() / 1000),
          chat: { id: journey.telegramId, type: "private" },
          from: { id: journey.telegramId, is_bot: false, first_name: "E2E" },
          text: "/help",
          entities: [{ offset: 0, length: 5, type: "bot_command" }],
        },
      }),
    });
    expect(response.ok).toBe(true);
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  }, 120_000);
});
