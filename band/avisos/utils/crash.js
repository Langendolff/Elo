// Shows an exception on screen instead of leaving a black page.
export function showCrash(where, e) {
  try {
    hmUI.createWidget(hmUI.widget.FILL_RECT, { x: 0, y: 0, w: 194, h: 368, color: 0x400000 });
    hmUI.createWidget(hmUI.widget.TEXT, {
      x: 6, y: 20, w: 182, h: 330,
      color: 0xffffff, text_size: 15,
      align_h: hmUI.align.LEFT, align_v: hmUI.align.TOP,
      text_style: hmUI.text_style.WRAP,
      text: "Erro em " + where + ":\n" + String(e) + "\n" + String((e && e.stack) || "").slice(0, 300),
    });
  } catch (ignored) {
    // nothing else we can do
  }
}
