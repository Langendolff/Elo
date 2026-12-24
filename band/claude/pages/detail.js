import { DEVICE_WIDTH } from "../utils/config/device";
import { showCrash } from "../utils/crash";
import { measureHeight } from "../utils/text";
import { ago, kindOf, pageRequest } from "../utils/format";

const { messageBuilder } = getApp()._options.globalData;

const W = DEVICE_WIDTH; // 194 on Band 7
const TEXT_SIZE = 16;
const MAX_CHARS = 3000; // keep the page light; the rest is on the PC

/** Full text of one Claude Code event. Param: { id } */
Page({
  state: { destroyed: false, id: null, message: null },

  onInit(param) {
    try {
      const p = typeof param === "string" && param ? JSON.parse(param) : param || {};
      this.state.id = p.id;
    } catch (e) {
      this.state.id = null;
    }
  },

  build() {
    this.state.destroyed = false;
    try {
      this.state.message = hmUI.createWidget(hmUI.widget.TEXT, {
        x: 8, y: 140, w: W - 16, h: 40,
        color: 0x777777, text_size: 16,
        align_h: hmUI.align.CENTER_H, align_v: hmUI.align.CENTER_V,
        text: "Carregando...",
      });
      pageRequest(this, messageBuilder, "EVENT", { id: this.state.id })
        .then((e) => this.draw(e))
        .catch((err) => this.state.message.setProperty(hmUI.prop.TEXT, "Erro: " + String(err).slice(0, 40)));
    } catch (e) {
      showCrash("detail", e);
    }
  },

  onDestroy() {
    this.state.destroyed = true;
  },

  draw(e) {
    hmUI.deleteWidget(this.state.message);
    const k = kindOf(e.kind);
    let y = 30; // below the rounded top edge
    hmUI.createWidget(hmUI.widget.TEXT, {
      x: 10, y, w: W - 20, h: 22,
      color: k.color, text_size: 16,
      align_h: hmUI.align.LEFT, align_v: hmUI.align.CENTER_V,
      text: k.label + " · " + ago(Date.now() - e.ts),
    });
    y += 24;
    if (e.project) {
      hmUI.createWidget(hmUI.widget.TEXT, {
        x: 10, y, w: W - 20, h: 20,
        color: 0x888888, text_size: 14,
        align_h: hmUI.align.LEFT, align_v: hmUI.align.CENTER_V,
        text_style: hmUI.text_style.ELLIPSIS,
        text: e.project,
      });
      y += 24;
    }
    y += 6;

    let text = e.text || e.title || "(sem texto)";
    if (text.length > MAX_CHARS) text = text.slice(0, MAX_CHARS) + "…";
    // One widget per paragraph keeps each TEXT a sane height.
    text.split(/\n+/).forEach((para) => {
      if (!para.trim()) return;
      const h = measureHeight(para, TEXT_SIZE, W - 20) + 6;
      hmUI.createWidget(hmUI.widget.TEXT, {
        x: 10, y, w: W - 20, h,
        color: 0xeeeeee, text_size: TEXT_SIZE,
        align_h: hmUI.align.LEFT, align_v: hmUI.align.TOP,
        text_style: hmUI.text_style.WRAP,
        text: para,
      });
      y += h + 6;
    });
    // Bottom padding so the last line can scroll above the screen edge.
    hmUI.createWidget(hmUI.widget.FILL_RECT, { x: 0, y, w: W, h: 40, color: 0x000000 });
  },
});
