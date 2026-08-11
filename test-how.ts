import { Bot, Context } from "grammy";
const bot = new Bot("dummy");
bot.command("how", (ctx) => {
  console.log("how match:", ctx.match);
});
bot.handleUpdate({
  update_id: 1,
  message: {
    message_id: 1,
    date: 1,
    chat: { id: 1, type: "private" },
    text: "/how say hello",
    entities: [{ type: "bot_command", offset: 0, length: 4 }]
  }
});
