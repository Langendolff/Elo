// Shared formatting for the Claude app.

export const KINDS = {
  stop: { label: "Terminou", color: 0x30d158 },
  permission: { label: "Permissão", color: 0xff9f0a },
  idle: { label: "Esperando você", color: 0x64d2ff },
  subagent: { label: "Subagente", color: 0x30d158 },
  notification: { label: "Aviso", color: 0xaaaaaa },
};

export function kindOf(k) {
  return KINDS[k] || KINDS.notification;
}

/** "agora", "5 min", "3 h", "2 d" for an elapsed time in ms. */
export function ago(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  if (s < 60) return "agora";
  const m = Math.floor(s / 60);
  if (m < 60) return m + " min";
  const h = Math.floor(m / 60);
  if (h < 24) return h + " h";
  return Math.floor(h / 24) + " d";
}

/** "25 min", "1h05", "3d 4h" for a remaining time in ms. */
export function until(ms) {
  const m = Math.max(0, Math.round(ms / 60000));
  if (m < 60) return m + " min";
  const h = Math.floor(m / 60);
  if (h < 24) {
    const r = m % 60;
    return h + "h" + (r < 10 ? "0" : "") + r;
  }
  return Math.floor(h / 24) + "d " + (h % 24) + "h";
}

/** Wraps messageBuilder.request; drops replies once `page.state.destroyed`. */
export function pageRequest(page, messageBuilder, method, params) {
  return new Promise((resolve, reject) => {
    messageBuilder.request({ method, params }).then(
      (data) => {
        if (page.state.destroyed) return;
        if (data.error) return reject(new Error(data.error));
        if (data.result && data.result.error) return reject(new Error(data.result.error));
        resolve(data.result);
      },
      (e) => {
        if (!page.state.destroyed) reject(e);
      }
    );
  });
}
