import fs from 'fs';
import path from 'path';

const botTsPath = 'typescript/src/presentation/bot.ts';
const handlersDir = 'typescript/src/presentation/handlers';

const botTsCode = fs.readFileSync(botTsPath, 'utf8');

const createBotIndex = botTsCode.indexOf('export function createBot');
const beforeCreateBot = botTsCode.substring(0, createBotIndex);
const createBotBody = botTsCode.substring(createBotIndex);

const state = `export const activePracticeUsers = new Set<number>();`;

const sharedCode = `import { InlineKeyboard, InputFile, type Context, GrammyError, HttpError } from "grammy";
import { formatUserMessage } from "../formatters.js";
import {
  MAX_VOICE_DURATION_SECONDS,
  PENDING_AWAITING_CUSTOM_TOPIC,
  PENDING_AWAITING_HOW_TO_SAY,
} from "../../core/constants.js";
import {
  advancedSettingsKeyboard,
  languageKeyboard,
  learnerLevelKeyboard,
  pronounsKeyboard,
  practiceTopicKeyboard,
  replyModeKeyboard,
  settingsKeyboard,
  voiceSpeedKeyboard,
} from "../keyboards.js";
import type { MessageResponse, UserSettings } from "../../core/models.js";
import { RestClientError, type RestClient } from "../../infrastructure/rest-client.js";
import type { SettingsService } from "../../application/settings-service.js";
import type { TelegramFileStore } from "../../infrastructure/telegram-file-store.js";
import type { Translator } from "../../application/translator.js";

export type Dependencies = {
  rest: RestClient;
  settings: SettingsService;
  translator: Translator;
  adminIds?: ReadonlySet<number>;
  files?: TelegramFileStore;
};

${state}

${beforeCreateBot.replace(/import .*?from ".*?";\n/g, '').replace('export type Dependencies = {', '// export type Dependencies').trim()}
`;

const commandMatches = [...createBotBody.matchAll(/bot\.command\("[^"]+", async \(context\) => \{[\s\S]*?\}\);/g)];
const commandsCode = `import type { Bot } from "grammy";
import type { Dependencies } from "./shared.js";
import { current, startConversationReset, sendHowToSay, pendingHowPromptIds } from "./shared.js";
import { languageKeyboard, learnerLevelKeyboard, pronounsKeyboard, practiceTopicKeyboard, replyModeKeyboard, settingsKeyboard, voiceSpeedKeyboard, advancedSettingsKeyboard } from "../keyboards.js";

export function registerCommands(bot: Bot, dependencies: Dependencies) {
  const { rest, settings, translator } = dependencies;

${commandMatches.map(m => m[0]).join('\n\n')}
}
`;

const callbackMatches = [...createBotBody.matchAll(/bot\.callbackQuery\([^\)]+, async \(context\) => \{[\s\S]*?\}\);/g)];
const callbacksCode = `import type { Bot, InlineKeyboard } from "grammy";
import type { Dependencies } from "./shared.js";
import { 
  authorize, startConversationReset, recordAnalyticsEvent, 
  sendTopicOpener, applyCorrection, recentCorrections 
} from "./shared.js";
import {
  advancedSettingsKeyboard, languageKeyboard, learnerLevelKeyboard,
  pronounsKeyboard, practiceTopicKeyboard, replyModeKeyboard,
  settingsKeyboard, voiceSpeedKeyboard
} from "../keyboards.js";

export function registerCallbacks(bot: Bot, dependencies: Dependencies) {
  const { rest, settings, translator } = dependencies;

${callbackMatches.map(m => m[0]).join('\n\n')}
}
`;

const textMsgMatch = createBotBody.match(/bot\.on\("message:text", async \(context, next\) => \{[\s\S]*?\}\);/)[0];
const voiceMsgMatch = createBotBody.match(/bot\.on\("message:voice", async \(context\) => \{[\s\S]*?\}\);/)[0];
const botCmdMsgMatch = createBotBody.match(/bot\.on\("message:entities:bot_command", async \(context\) => \{[\s\S]*?\}\);/)[0];

const messagesCode = `import type { Bot } from "grammy";
import type { Dependencies } from "./shared.js";
import { 
  authorize, pendingHowPromptIds, sendHowToSay,
  customTopicRejectionKey, sendTopicOpener, replyWithPaywall,
  replyWithPracticeFailure, applyCorrection, sendPracticeReply,
  activePracticeUsers, current
} from "./shared.js";
import { MAX_VOICE_DURATION_SECONDS, PENDING_AWAITING_CUSTOM_TOPIC, PENDING_AWAITING_HOW_TO_SAY } from "../../core/constants.js";
import { practiceTopicKeyboard } from "../keyboards.js";
import { RestClientError } from "../../infrastructure/rest-client.js";

export function registerMessages(bot: Bot, dependencies: Dependencies) {
  const { rest, settings, translator, files } = dependencies;
  const token = bot.token;

${textMsgMatch}

${voiceMsgMatch}

${botCmdMsgMatch}
}
`;

const newBotCode = `import { Bot } from "grammy";
import { notifyAdmins } from "../../infrastructure/admin-notify.js";
import { createTelegramCdnFileStore } from "../../infrastructure/telegram-file-store.js";
import type { Dependencies } from "./handlers/shared.js";
import { formatBotError } from "./handlers/shared.js";
import { registerCommands } from "./handlers/commands.js";
import { registerCallbacks } from "./handlers/callbacks.js";
import { registerMessages } from "./handlers/messages.js";

export function createBot(token: string, dependencies: Omit<Dependencies, "files"> & { files?: Dependencies["files"] }): Bot {
  const files = dependencies.files ?? createTelegramCdnFileStore();
  const botDependencies: Dependencies = { ...dependencies, files };
  const bot = new Bot(token);

  registerCommands(bot, botDependencies);
  registerCallbacks(bot, botDependencies);
  registerMessages(bot, botDependencies);

  bot.catch(({ error }) => {
    const message = formatBotError(error);
    process.stderr.write(\`\${message}\\n\`);
    void notifyAdmins(bot, botDependencies.adminIds ?? new Set(), message);
  });
  return bot;
}
`;

fs.writeFileSync(path.join(handlersDir, 'shared.ts'), sharedCode);
fs.writeFileSync(path.join(handlersDir, 'commands.ts'), commandsCode);
fs.writeFileSync(path.join(handlersDir, 'callbacks.ts'), callbacksCode);
fs.writeFileSync(path.join(handlersDir, 'messages.ts'), messagesCode);
fs.writeFileSync(botTsPath, newBotCode);

console.log('Bot refactored.');
