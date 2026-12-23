import { DEVICE_WIDTH } from "../utils/config/device";
import { showCrash } from "../utils/crash";
import { measureHeight } from "../utils/text";
import { pageRequest, parseParam } from "../utils/format";
import { sendReply } from "../utils/send";

const { messageBuilder } = getApp()._options.globalData;

const W = DEVICE_WIDTH; // 194 on Band 7
const TOP = 30;

/** Pick one of the ready-made replies (edited in the Elo app). Param: { key, title } */
Page({
  state: { destroyed: false, key: "", title: "", widgets: [], sending: false },

  onInit(param) {
    const p = parseParam(param);
    this.state.key = p.key || "";
    this.state.title = p.title || "";
  },

  build() {
    this.state.destroyed = false;
    try {
      this.status("Carregando...");
      pageRequest(this, messageBuilder, "REPLIES")
        .then((res) => this.draw(res.replies || []))
        .catch((e) => this.status("Erro: " + String(e).slice(0, 60)));
    } catch (e) {
      showCrash("reply", e);
    }
  },

  onDestroy() {
    this.state.destroyed = true;
  },

  clear() {
    this.state.widgets.forEach((w) => hmUI.deleteWidget(w));
    this.state.widgets = [];
  },

  status(text) {
    this.clear();
    this.state.widgets.push(hmUI.createWidget(hmUI.widget.TEXT, {
      x: 10, y: 140, w: W - 20, h: 100, color: 0xaaaaaa, text_size: 16,
      align_h: hmUI.align.CENTER_H, align_v: hmUI.align.TOP,
      text_style: hmUI.text_style.WRAP, text,
    }));
  },

  draw(replies) {
    this.clear();
    let y = TOP;
    this.state.widgets.push(hmUI.createWidget(hmUI.widget.TEXT, {
      x: 8, y, w: W - 16, h: 24, color: 0x999999, text_size: 14,
      align_h: hmUI.align.CENTER_H, align_v: hmUI.align.CENTER_V,
      text_style: hmUI.text_style.ELLIPSIS, text: "Para " + this.state.title,
    }));
    y += 32;
    replies.forEach((text) => {
      const h = Math.max(44, measureHeight(text, 16, W - 52) + 16);
      // Defer: the tap handler must not delete its own widget (freezes the band).
      const tap = () => timer.createTimer(30, 0, () => this.send(text));
      this.state.widgets.push(hmUI.createWidget(hmUI.widget.BUTTON, {
        x: 6, y, w: W - 12, h, radius: 14, text: "",
        normal_color: 0x2c2c2e, press_color: 0x48484a, click_func: tap,
      }));
      const t = hmUI.createWidget(hmUI.widget.TEXT, {
        x: 16, y, w: W - 32, h, color: 0xffffff, text_size: 16,
        align_h: hmUI.align.CENTER_H, align_v: hmUI.align.CENTER_V,
        text_style: hmUI.text_style.WRAP, text,
      });
      t.addEventListener(hmUI.event.CLICK_UP, tap);
      this.state.widgets.push(t);
      y += h + 8;
    });
  },

  send(text) {
    if (this.state.sending) return;
    this.state.sending = true;
    this.status("Enviando...");
    sendReply(this, messageBuilder, this.state.key, text, (msg) => {
      this.state.sending = false;
      this.status(msg);
    });
  },
});
