// Text that shrinks its font until it fits its box, so long titles and lyric
// lines are shown whole instead of being cut.

function estimateHeight(text, size, width) {
  // Fallback if getTextLayout is unavailable: greedy word wrap with an
  // average glyph width of ~0.58 * size.
  const perLine = Math.max(1, Math.floor(width / (size * 0.58)));
  let lines = 0;
  String(text).split("\n").forEach((para) => {
    let len = 0;
    lines += 1;
    para.split(" ").forEach((word) => {
      const add = (len ? 1 : 0) + word.length;
      if (len + add > perLine && len > 0) {
        lines += 1;
        len = word.length;
      } else {
        len += add;
      }
    });
  });
  return Math.ceil(lines * size * 1.3);
}

// hmUI.getTextLayout is documented for API 1.0 but the app went black on the
// Band 7 when it was used, so it stays off unless explicitly re-enabled.
const USE_NATIVE_LAYOUT = false;

export function measureHeight(text, size, width) {
  if (USE_NATIVE_LAYOUT && typeof hmUI.getTextLayout === "function") {
    try {
      const r = hmUI.getTextLayout(String(text), { text_size: size, text_width: width, wrapped: 1 });
      if (r && r.height > 0) return r.height;
    } catch (e) {
      // fall through to the estimate
    }
  }
  return estimateHeight(text, size, width);
}

/** Largest size in `sizes` (descending) whose wrapped text fits in width x height. */
export function fitSize(text, width, height, sizes) {
  for (let i = 0; i < sizes.length; i++) {
    if (measureHeight(text, sizes[i], width) <= height) return sizes[i];
  }
  return sizes[sizes.length - 1];
}

/**
 * Creates a wrapping TEXT widget whose font size adapts to its content.
 * `opts` are normal TEXT options (x, y, w, h, color, align_*); `sizes` are the
 * allowed font sizes, largest first. Returns { widget, set(text) }.
 */
export function createFitText(opts, sizes, create) {
  const make = create || ((type, o) => hmUI.createWidget(type, o));
  const base = Object.assign({}, opts, { text_style: hmUI.text_style.WRAP });
  const widget = make(hmUI.widget.TEXT, Object.assign({}, base, { text_size: sizes[0], text: opts.text || "" }));
  let current = { text: opts.text || "", size: sizes[0] };
  return {
    widget,
    set(text) {
      text = text || "";
      const size = text ? fitSize(text, opts.w, opts.h, sizes) : sizes[0];
      if (text === current.text && size === current.size) return;
      current = { text, size };
      widget.setProperty(hmUI.prop.MORE, Object.assign({}, base, { text, text_size: size }));
    },
  };
}
