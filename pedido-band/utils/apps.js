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

export function appBadge(id) {
  return APPS[id] || OTHER;
}

/** Draws the badge at (x, y); `add` creates and tracks a widget. */
export function drawBadge(add, id, x, y, size) {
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
