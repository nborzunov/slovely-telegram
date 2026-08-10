const { Bot, Context } = require("grammy");
const bot = new Bot("dummy");
bot.callbackQuery("test", (ctx) => {
  console.log("Chat ID:", ctx.chat?.id);
});
const update = {
  update_id: 1,
  callback_query: {
    id: "1",
    from: { id: 123, is_bot: false, first_name: "Test" },
    message: {
      message_id: 456,
      chat: { id: 789, type: "private" },
      date: 123456,
      text: "hello"
    },
    chat_instance: "123",
    data: "test"
  }
};
bot.handleUpdate(update);
