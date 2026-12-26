import { DEVICE_WIDTH } from "../utils/config/device";
import { showCrash } from "../utils/crash";
import { go } from "../utils/nav";
import { measureHeight } from "../utils/text";
import { hhmm, pageRequest, parseParam } from "../utils/format";
import { editCache, openMemo, poll } from "../utils/cache";

const { messageBuilder } = getApp()._options.globalData;

const W = DEVICE_WIDTH; // 194 on Band 7
const TOP = 30;
const SIZE = 15;
const BUBBLE_W = W - 30;
const PAD = 8;
const ME = 0x1f4f6b;
const THEM = 0x2c2c2e;
const ACCENT = 0x5ac8fa;
const REFRESH_S = 10;

/** One conversation: latest messages (oldest first) and the reply buttons. Param: { key, title } */
Page({
  state: { destroyed: false, key: "", title: "", widgets: [], sig: "", tick: null, memo: null, dismissing: false },

  onInit(param) {
    const p = parseParam(param);
    this.state.key = p.key || "";
    this.state.title = p.title || "";
  },

  build() {
    this.state.destroyed = false;
    try {
      // The last conversation opened is kept: reopening it shows it at once.
      this.state.memo = openMemo("chat", this.state.key);
      if (this.state.memo.last) this.draw(this.state.memo.last);
      this.load();
      this.state.tick = timer.createTimer(REFRESH_S * 1000, REFRESH_S * 1000, () => this.load());
    } catch (e) {
      showCrash("chat", e);
    }
  },

  onDestroy() {
    this.state.destroyed = true;
    if (this.state.tick) timer.stopTimer(this.state.tick);
  },

  load() {
    poll(this, messageBuilder, "CHAT", { key: this.state.key, limit: 12 }, this.state.memo)
      .then((res) => this.draw(res))
      .catch((e) => {
        // Keep the messages on screen when only a refresh failed.
        if (!this.state.memo.last) this.draw({ error: String(e).replace("Error: ", "") });
      });
  },

  dismiss() {
    if (this.state.dismissing) return;
    this.state.dismissing = true;
    const key = this.state.key;
    pageRequest(this, messageBuilder, "DISMISS", { key })
      .then(() => {
        // Off the saved list too, or the list shows it again until the phone answers.
        editCache("chats", (d) => Object.assign({}, d, { chats: (d.chats || []).filter((c) => c.key !== key) }));
      })
      .then(() => timer.createTimer(30, 0, () => { if (!this.state.destroyed) hmApp.goBack(); }))
      .catch(() => { this.state.dismissing = false; });
  },

  add(type, o) {
    const w = hmUI.createWidget(type, o);
    this.state.widgets.push(w);
    return w;
  },

  draw(res) {
    const st = this.state;
    const msgs = res.messages || [];
    const sig = res.error || msgs.map((m) => m.ts + m.text.length).join(",") + ":" + res.canReply + ":" + res.canMarkRead;
    if (sig === st.sig) return;
    st.sig = sig;
    st.widgets.forEach((w) => hmUI.deleteWidget(w));
    st.widgets = [];

    let y = TOP;
    this.add(hmUI.widget.TEXT, {
      x: 8, y, w: W - 16, h: 26, color: 0xffffff, text_size: 18,
      align_h: hmUI.align.CENTER_H, align_v: hmUI.align.CENTER_V,
      text_style: hmUI.text_style.ELLIPSIS, text: res.title || st.title,
    });
    y += 34;
    if (res.error) {
      this.add(hmUI.widget.TEXT, {
        x: 10, y, w: W - 20, h: 80, color: 0x888888, text_size: 15,
        align_h: hmUI.align.CENTER_H, align_v: hmUI.align.TOP,
        text_style: hmUI.text_style.WRAP, text: res.error,
      });
      return;
    }
    msgs.forEach((m) => {
      const head = m.me ? "Você · " + hhmm(m.ts) : (res.group && m.sender ? m.sender + " · " : "") + hhmm(m.ts);
      const textH = measureHeight(m.text, SIZE, BUBBLE_W - 2 * PAD);
      const h = textH + 20 + 2 * PAD - 4;
      const x = m.me ? W - 6 - BUBBLE_W : 6;
      this.add(hmUI.widget.FILL_RECT, { x, y, w: BUBBLE_W, h, radius: 12, color: m.me ? ME : THEM });
      this.add(hmUI.widget.TEXT, {
        x: x + PAD, y: y + 4, w: BUBBLE_W - 2 * PAD, h: 18,
        color: m.me ? ACCENT : 0x999999, text_size: 12,
        align_h: hmUI.align.LEFT, align_v: hmUI.align.CENTER_V,
        text_style: hmUI.text_style.ELLIPSIS, text: head,
      });
      this.add(hmUI.widget.TEXT, {
        x: x + PAD, y: y + 22, w: BUBBLE_W - 2 * PAD, h: textH + 4,
        color: 0xffffff, text_size: SIZE,
        align_h: hmUI.align.LEFT, align_v: hmUI.align.TOP,
        text_style: hmUI.text_style.WRAP, text: m.text,
      });
      y += h + 6;
    });

    y += 6;
    const button = (label, color, ink, onTap) => {
      this.add(hmUI.widget.BUTTON, {
        x: 10, y, w: W - 20, h: 44, radius: 22, text: label, text_size: 16,
        color: ink, normal_color: color, press_color: 0xaaaaaa, click_func: onTap,
      });
      y += 50;
    };
    if (res.canReply) {
      const p = { key: st.key, title: res.title || st.title };
      button("Escrever", ACCENT, 0x000000, () => go("pages/keyboard", p));
      button("Respostas prontas", 0xdddddd, 0x000000, () => go("pages/reply", p));
    } else {
      this.add(hmUI.widget.TEXT, {
        x: 10, y, w: W - 20, h: 54, color: 0x888888, text_size: 13,
        align_h: hmUI.align.CENTER_H, align_v: hmUI.align.TOP,
        text_style: hmUI.text_style.WRAP,
        text: "Para responder, espere uma nova mensagem desta conversa.",
      });
      y += 58;
    }
    // Marks it read in the app when it can, and takes it off the phone and this list.
    button(res.canMarkRead ? "Marcar como lida" : "Dispensar", 0x3a3a3c, 0xffffff, () => this.dismiss());
    this.add(hmUI.widget.FILL_RECT, { x: 0, y, w: W, h: 30, color: 0x000000 }); // bottom margin
  },
});
