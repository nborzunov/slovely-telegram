import logging
from telegram.ext import ContextTypes
from telegram import InlineKeyboardMarkup, InlineKeyboardButton

logger = logging.getLogger(__name__)

async def broadcast_phrase_job(context: ContextTypes.DEFAULT_TYPE):
    app_data = context.application.bot_data
    rest = app_data["rest"]
    
    try:
        phrase = await rest.get_pending_phrase_broadcast()
        if not phrase:
            return

        users = await rest.get_all_telegram_ids()
        
        # Format message
        import html
        phrase_text = html.escape(phrase.phrase_text)
        text = f"🌟 <b>Phrase of the Day</b> 🌟\n\n<i>{phrase_text}</i>"
        if phrase.translation:
            translation = html.escape(phrase.translation)
            text += f"\n\n🇬🇧 {translation}"
            
        if phrase.examples:
            text += "\n\n<b>Examples:</b>"
            for ex in phrase.examples:
                if "(" in ex and ex.endswith(")"):
                    sl, en = ex.rsplit("(", 1)
                    sl_esc = html.escape(sl.strip())
                    en_esc = html.escape(en.strip(') '))
                    text += f"\n🔹 <b>{sl_esc}</b>\n<blockquote><i>{en_esc}</i></blockquote>"
                else:
                    text += f"\n🔹 <i>{html.escape(ex)}</i>"
                
        text += "\n\n💡 <i>Tip: Try using this phrase in your chat today to add it to your active vocabulary!</i>"
        
        keyboard = InlineKeyboardMarkup([
            [
                InlineKeyboardButton("👍 Useful", callback_data=f"phrase_feedback:{phrase.id}:useful"),
                InlineKeyboardButton("👎 Not useful", callback_data=f"phrase_feedback:{phrase.id}:not_useful")
            ]
        ])

        for uid in users:
            try:
                await context.bot.send_message(
                    chat_id=uid,
                    text=text,
                    parse_mode="HTML",
                    reply_markup=keyboard
                )
            except Exception as e:
                logger.error(f"Failed to send phrase to {uid}: {e}")
        
        await rest.mark_phrase_broadcasted(phrase.id)

    except Exception as e:
        logger.error(f"Error in broadcast_phrase_job: {e}")

from telegram import Update

async def phrase_feedback_callback(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    query = update.callback_query
    await query.answer()
    
    parts = query.data.split(":")
    if len(parts) == 3:
        phrase_id = int(parts[1])
        action = parts[2]
        rest = context.application.bot_data["rest"]
        await rest.send_phrase_feedback(phrase_id, action)
        
        text = query.message.text
        # Map action to a nice string
        feedback_str = "Useful" if action == "useful" else "Not useful"
        await query.edit_message_text(text=text + f"\n\n_Thanks for the feedback! ({feedback_str})_", parse_mode="Markdown")
