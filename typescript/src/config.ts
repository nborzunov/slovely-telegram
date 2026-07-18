import { z } from "zod";

const envSchema = z.object({
  TELEGRAM_BOT_TOKEN: z.string().min(1),
  SLOVELY_REST_URL: z.string().min(1).default("http://localhost:8080"),
  TELEGRAM_REST_API_TOKEN: z.string().min(1).optional(),
  SLOVELY_REST_API_TOKEN: z.string().min(1).optional(),
  TELEGRAM_MODE: z.enum(["polling", "webhook"]).default("polling"),
  WEBHOOK_URL: z.string().url().optional(),
  WEBHOOK_PATH: z.string().default("/webhook"),
  WEBHOOK_SECRET: z.string().optional(),
  WEBHOOK_LISTEN_HOST: z.string().default("0.0.0.0"),
  WEBHOOK_PORT: z.coerce.number().int().min(1).max(65535).default(8081),
  LOCALES_DIR: z.string().default("locales"),
  ADMIN_TELEGRAM_IDS: z.string().default(""),
  RAILWAY_ENVIRONMENT: z.string().optional(),
  RAILWAY_PROJECT_ID: z.string().optional(),
});

export type TelegramConfig = {
  botToken: string;
  restUrl: string;
  restApiToken: string;
  mode: "polling" | "webhook";
  webhookUrl?: string;
  webhookPath: string;
  webhookSecret?: string;
  webhookListenHost: string;
  webhookPort: number;
  localesDir: string;
  adminTelegramIds: ReadonlySet<number>;
};

export function loadConfig(environment: NodeJS.ProcessEnv = process.env): TelegramConfig {
  const parsed = envSchema.parse(environment);
  const isRailway = Boolean(parsed.RAILWAY_ENVIRONMENT || parsed.RAILWAY_PROJECT_ID);
  const restToken = parsed.TELEGRAM_REST_API_TOKEN ?? parsed.SLOVELY_REST_API_TOKEN;
  if (!restToken) throw new Error("TELEGRAM_REST_API_TOKEN or SLOVELY_REST_API_TOKEN is required");
  if (parsed.TELEGRAM_MODE === "webhook" && !parsed.WEBHOOK_URL) {
    throw new Error("WEBHOOK_URL is required when TELEGRAM_MODE=webhook");
  }
  let restUrl = parsed.SLOVELY_REST_URL.trim().replace(/\/$/, "");
  if (!restUrl.includes("://")) restUrl = `http://${restUrl}`;
  const url = new URL(restUrl);
  if (isRailway && ["localhost", "127.0.0.1"].includes(url.hostname)) {
    throw new Error(
      "SLOVELY_REST_URL must point at the slovely-rest Railway service, not localhost",
    );
  }
  if (url.hostname.endsWith(".railway.internal") && !url.port) url.port = "8080";
  const webhookPath = parsed.WEBHOOK_PATH.trim();
  const adminTelegramIds = new Set(
    parsed.ADMIN_TELEGRAM_IDS.split(",")
      .map((value) => value.trim())
      .filter(Boolean)
      .map((value) => z.coerce.number().int().parse(value)),
  );
  return {
    botToken: parsed.TELEGRAM_BOT_TOKEN,
    restUrl: url.toString().replace(/\/$/, ""),
    restApiToken: restToken,
    mode: parsed.TELEGRAM_MODE,
    ...(parsed.WEBHOOK_URL ? { webhookUrl: parsed.WEBHOOK_URL.replace(/\/$/, "") } : {}),
    webhookPath: webhookPath.startsWith("/") ? webhookPath : `/${webhookPath}`,
    ...(parsed.WEBHOOK_SECRET ? { webhookSecret: parsed.WEBHOOK_SECRET } : {}),
    webhookListenHost: parsed.WEBHOOK_LISTEN_HOST,
    webhookPort: parsed.WEBHOOK_PORT,
    localesDir: parsed.LOCALES_DIR,
    adminTelegramIds,
  };
}
