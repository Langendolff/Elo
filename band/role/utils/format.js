// Shared helpers for the Recado app.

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

/** "14:05" for an epoch in ms. */
export function hhmm(ts) {
  const d = new Date(ts);
  const p = (n) => (n < 10 ? "0" : "") + n;
  return p(d.getHours()) + ":" + p(d.getMinutes());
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

/** Page params arrive as a JSON string on Zepp OS 1.0. */
export function parseParam(param) {
  try {
    return typeof param === "string" && param ? JSON.parse(param) : param || {};
  } catch (e) {
    return {};
  }
}
