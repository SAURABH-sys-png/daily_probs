import type { Button, Out } from "../core/types";

const MAX_TEXT = 4000;

export async function tg(token: string, method: string, body: unknown): Promise<any> {
  const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const json = (await res.json().catch(() => ({}))) as { ok?: boolean; description?: string };
  if (!json.ok) console.error(`telegram ${method} failed: ${res.status} ${json.description ?? ""}`);
  return json;
}

const keyboard = (buttons: Button[][]) => ({
  inline_keyboard: buttons.map((row) => row.map((b) => ({ text: b.text, callback_data: b.data }))),
});

export async function deliver(token: string, chatId: string, outs: Out[]): Promise<void> {
  for (const o of outs) {
    switch (o.kind) {
      case "text":
        await tg(token, "sendMessage", {
          chat_id: chatId,
          text: o.text.length > MAX_TEXT ? `${o.text.slice(0, MAX_TEXT)}…` : o.text,
          parse_mode: "HTML",
          link_preview_options: { is_disabled: true },
          ...(o.buttons?.length ? { reply_markup: keyboard(o.buttons) } : {}),
        });
        break;
      case "photo":
        await tg(token, "sendPhoto", { chat_id: chatId, photo: o.fileId, caption: o.caption, parse_mode: "HTML" });
        break;
      case "answerCallback":
        await tg(token, "answerCallbackQuery", { callback_query_id: o.callbackId, text: o.text });
        break;
      case "editButtons":
        await tg(token, "editMessageReplyMarkup", { chat_id: chatId, message_id: o.messageId, reply_markup: keyboard(o.buttons) });
        break;
    }
  }
}
