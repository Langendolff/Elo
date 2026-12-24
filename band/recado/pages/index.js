import { DEVICE_WIDTH } from "../utils/config/device";
import { showCrash } from "../utils/crash";
import { followLaunch, go } from "../utils/nav";
import { ago, pageRequest } from "../utils/format";

const { messageBuilder } = getApp()._options.globalData;

const W = DEVICE_WIDTH; // 194 on Band 7
const TOP = 30; // clear of the rounded top edge
const ROW_H = 70;
const GAP = 6;
const BG = 0x1c1c1e;
const BG_PRESSED = 0x3a3a3c;
const ACCENT = 0x5ac8fa;
const REFRESH_S = 15;
// Which app a chat came from: a letter in the app's color, left of the name.
const APPS = {
  wa: { letter: "W", color: 0x25d366 },
  tg: { letter: "T", color: 0x2aabee },
  ig: { letter: "I", color: 0xe1306c },
  dc: { letter: "D", color: 0x5865f2 },
};
const BADGE = 18;

/** WhatsApp, Telegram, Instagram and Discord conversations seen by the Elo app, most recent first. */
Page({
  state: { destroyed: false, rows: [], key: null, empty: null, tick: null },

  build() {
    this.state.destroyed = false;
    try {
      hmUI.createWidget(hmUI.widget.TEXT, {
        x: 8, y: TOP, w: W - 16, h: 30, color: 0xffffff, text_size: 20,
        align_h: hmUI.align.CENTER_H, align_v: hmUI.align.CENTER_V, text: "Conversas",
      });
      this.state.empty = hmUI.createWidget(hmUI.widget.TEXT, {
        x: 10, y: TOP + 50, w: W - 20, h: 160, color: 0x888888, text_size: 15,
        align_h: hmUI.align.CENTER_H, align_v: hmUI.align.TOP,
        text_style: hmUI.text_style.WRAP, text: "Carregando...",
      });
      this.refresh();
      followLaunch();
      this.state.tick = timer.createTimer(REFRESH_S * 1000, REFRESH_S * 1000, () => this.refresh());
    } catch (e) {
      showCrash("index", e);
    }
  },

  onDestroy() {
    this.state.destroyed = true;
    if (this.state.tick) timer.stopTimer(this.state.tick);
  },

  refresh() {
    pageRequest(this, messageBuilder, "CHATS")
      .then((res) => this.draw(res))
      .catch((e) => this.state.empty.setProperty(hmUI.prop.TEXT, "Elo indisponível\n" + String(e).slice(0, 60)));
  },

  draw(res) {
    const st = this.state;
    const chats = res.chats || [];
    // Rebuild only when something changed, so the scroll position stays.
    const key = chats.map((c) => c.key + c.ts + "/" + c.unread + "/" + c.title).join("|");
    if (key === st.key) return;
    st.key = key;
    st.rows.forEach((w) => hmUI.deleteWidget(w));
    st.rows = [];
    st.empty.setProperty(hmUI.prop.TEXT, chats.length ? "" :
      "Você não tem novas mensagens.\n\nAs conversas aparecem aqui quando chega uma mensagem no WhatsApp, Telegram, Instagram ou Discord.");

    const add = (type, o) => {
      const w = hmUI.createWidget(type, o);
      st.rows.push(w);
      return w;
    };
    let y = TOP + 40;
    chats.forEach((c) => {
      const open = () => go("pages/chat", { key: c.key, title: c.title });
      add(hmUI.widget.BUTTON, {
        x: 6, y, w: W - 12, h: ROW_H, radius: 12, text: "",
        normal_color: BG, press_color: BG_PRESSED, click_func: open,
      });
      const app = APPS[c.app] || APPS.wa;
      add(hmUI.widget.FILL_RECT, {
        x: 14, y: y + 7, w: BADGE, h: BADGE, radius: BADGE / 2, color: app.color,
      });
      const badge = add(hmUI.widget.TEXT, {
        x: 14, y: y + 7, w: BADGE, h: BADGE, color: 0xffffff, text_size: 12,
        align_h: hmUI.align.CENTER_H, align_v: hmUI.align.CENTER_V, text: app.letter,
      });
      const nameX = 14 + BADGE + 6;
      const name = add(hmUI.widget.TEXT, {
        x: nameX, y: y + 4, w: W - 14 - nameX - (c.unread ? 34 : 0), h: 24,
        color: c.unread ? 0xffffff : 0xcccccc, text_size: 17,
        align_h: hmUI.align.LEFT, align_v: hmUI.align.CENTER_V,
        text_style: hmUI.text_style.ELLIPSIS, text: c.title,
      });
      const last = add(hmUI.widget.TEXT, {
        x: 14, y: y + 30, w: W - 28, h: 36,
        color: 0x888888, text_size: 14,
        align_h: hmUI.align.LEFT, align_v: hmUI.align.TOP,
        text_style: hmUI.text_style.WRAP,
        text: ago(res.now - c.ts) + " · " + (c.last || "").replace(/\s+/g, " "),
      });
      name.addEventListener(hmUI.event.CLICK_UP, open);
      last.addEventListener(hmUI.event.CLICK_UP, open);
      badge.addEventListener(hmUI.event.CLICK_UP, open);
      if (c.unread) {
        add(hmUI.widget.FILL_RECT, { x: W - 44, y: y + 6, w: 28, h: 20, radius: 10, color: ACCENT });
        add(hmUI.widget.TEXT, {
          x: W - 44, y: y + 6, w: 28, h: 20, color: 0x000000, text_size: 13,
          align_h: hmUI.align.CENTER_H, align_v: hmUI.align.CENTER_V,
          text: c.unread > 99 ? "99" : String(c.unread),
        });
      }
      y += ROW_H + GAP;
    });
  },
});
