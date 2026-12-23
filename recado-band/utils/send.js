import { pageRequest } from "./format";

/**
 * Sends a reply (WhatsApp, Telegram, Instagram, Discord) through the Elo app. On success shows "Enviado" via
 * [onStatus] and returns to the conversation; on failure reports the reason.
 */
export function sendReply(page, messageBuilder, key, text, onStatus) {
  pageRequest(page, messageBuilder, "REPLY", { key, text })
    .then((res) => {
      if (!res.ok) return onStatus("Não enviou:\n" + (res.error || "erro desconhecido"));
      onStatus("Enviado ✓");
      timer.createTimer(900, 0, () => {
        if (!page.state.destroyed) hmApp.goBack();
      });
    })
    .catch((e) => onStatus("Não enviou:\n" + String(e).replace("Error: ", "").slice(0, 80)));
}
