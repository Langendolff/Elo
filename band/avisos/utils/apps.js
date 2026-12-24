// Where each notice comes from: the band app that opens it, and the badge of the
// source app (ids from Messages.kt and Orders.kt in Elo; Claude events by kind).

/** App IDs from each app's app.json. */
export const BAND_APPS = {
  recado: 1143436,
  pedido: 1143597,
  claude: 1143421,
};

const BADGES = {
  // Recado
  wa: { letter: "W", color: 0x25d366, ink: 0xffffff },
  tg: { letter: "T", color: 0x2aabee, ink: 0xffffff },
  ig: { letter: "I", color: 0xe1306c, ink: 0xffffff },
  dc: { letter: "D", color: 0x5865f2, ink: 0xffffff },
  // Pedido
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
const CLAUDE = { letter: ">", color: 0xd97757, ink: 0xffffff };
const OTHER = { letter: "?", color: 0x666666, ink: 0xffffff };

export function badgeOf(item) {
  if (item.src === "claude") return CLAUDE;
  return BADGES[item.app] || OTHER;
}

/** Draws the badge at (x, y); `add` creates and tracks a widget. */
export function drawBadge(add, item, x, y, size) {
  const b = badgeOf(item);
  add(hmUI.widget.FILL_RECT, { x, y, w: size, h: size, radius: size / 2, color: b.color });
  return add(hmUI.widget.TEXT, {
    x, y, w: size, h: size, color: b.ink,
    text_size: b.letter.length > 1 ? Math.round(size * 0.5) : Math.round(size * 0.62),
    align_h: hmUI.align.CENTER_H, align_v: hmUI.align.CENTER_V, text: b.letter,
  });
}
