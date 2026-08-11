import { Bot } from "grammy";
const bot = new Bot("123:dummy", { botInfo: { id: 123, is_bot: true, first_name: "test", username: "test_bot" } });
bot.command("how", async (ctx) => {
  console.log("bot.command caught it!");
  console.log("ctx.match:", ctx.match);
  console.log("typeof ctx.match:", typeof ctx.match);
});
bot.on("message:text", (ctx, next) => {
  console.log("message:text caught it!");
  const leadingCommand = ctx.message.entities?.some(
    (entity) => entity.type === "bot_command" && entity.offset === 0,
  );
  if (leadingCommand) {
    console.log("leadingCommand is true, returning next()");
    return next();
  }
});
bot.handleUpdate({
  update_id: 1,
  message: {
    message_id: 1,
    date: 1,
    chat: { id: 1, type: "private" },
    text: "/how apple",
    entities: [{ type: "bot_command", offset: 0, length: 4 }]
  }
}).catch(e => console.error(e));
