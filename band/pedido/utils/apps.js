// Badge of each app (ids from Orders.kt in Elo): a letter on the app's color.
const APPS = {
  ifood: { letter: "i", color: 0xea1d2c, ink: 0xffffff },
  rappi: { letter: "R", color: 0xff441f, ink: 0xffffff },
  ueats: { letter: "E", color: 0x06c167, ink: 0x000000 },
  uber: { letter: "U", color: 0xffffff, ink: 0x000000 },
  99: { letter: "99", color: 0xffdd00, ink: 0x000000 },
  indrive: { letter: "in", color: 0xc1f11d, ink: 0x000000 },
  meli: { letter: "M", color: 0xffe600, ink: 0x2d3277 },
  shopee: { letter: "S", color: 0xee4d2d, ink: 0xffffff },
  amazon: { letter: "a", color: 0xff9900, ink: 0x000000 },
  ali: { letter: "A", color: 0xe62e04, ink: 0xffffff },
};
const OTHER = { letter: "?", color: 0x666666, ink: 0xffffff };

// Apps with a real icon in assets/band7/apps (tools/make_app_icons.py): 28 px,
// round, plus a dim "_off" copy for finished orders. The others draw their letter.
const ICONS = ["ifood", "99", "meli", "shopee", "amazon", "ali"];
export const ICON_SIZE = 28;

/** Path of the app's icon, or "" when it has none. */
export function appIcon(id, on) {
  return ICONS.indexOf(id) >= 0 ? "apps/" + id + (on === false ? "_off" : "") + ".png" : "";
}

export function appBadge(id) {
  return APPS[id] || OTHER;
}

/** Draws the badge at (x, y): the app's icon, or its letter on its color. `add` creates and tracks a widget. */
export function drawBadge(add, id, x, y, size, on) {
  const src = appIcon(id, on);
  if (src) return add(hmUI.widget.IMG, { x, y, w: ICON_SIZE, h: ICON_SIZE, src });
  const b = appBadge(id);
  add(hmUI.widget.FILL_RECT, { x, y, w: size, h: size, radius: size / 2, color: b.color });
  return add(hmUI.widget.TEXT, {
    x, y, w: size, h: size, color: b.ink, text_size: b.letter.length > 1 ? Math.round(size * 0.5) : Math.round(size * 0.62),
    align_h: hmUI.align.CENTER_H, align_v: hmUI.align.CENTER_V, text: b.letter,
  });
}

/** Thin progress bar; `pct` 0..100. */
export function drawProgress(add, x, y, w, pct, color) {
  add(hmUI.widget.FILL_RECT, { x, y, w, h: 4, radius: 2, color: 0x3a3a3c });
  const fill = Math.max(4, Math.round((w * pct) / 100));
  add(hmUI.widget.FILL_RECT, { x, y, w: fill, h: 4, radius: 2, color });
}

// Stages sent by Elo ("stage": 1..4, 0 unknown, -1 cancelled), named by kind of app.
const STAGES = {
  Comida: ["Confirmado", "Preparando", "A caminho", "Entregue"],
  Corrida: ["Confirmada", "Motorista vindo", "Em viagem", "Concluída"],
  Compras: ["Confirmado", "Enviado", "Saiu p/ entrega", "Entregue"],
};
export function stageNames(kind) {
  return STAGES[kind] || null;
}

/** Color used for the app's bars and dots: its badge color, kept readable on black. */
export function appTint(id) {
  const c = appBadge(id).color;
  return c === 0x666666 ? 0xffa726 : c;
}

/** Right side of a row header: the expected time, or how long ago, or how it ended. */
export function corner(o) {
  if (o.stage === -1) return { text: "cancelado", color: 0xff453a };
  if (!o.active) return { text: o.stage === 4 ? "entregue" : "encerrado", color: 0x777777 };
  // A range is too wide for the corner: its end says enough ("até 21:47").
  if (o.eta) return { text: o.eta.indexOf("–") > 0 ? "até " + o.eta.split("–")[1] : o.eta, color: 0xffffff };
  return { text: o.ago, color: 0x999999 };
}
