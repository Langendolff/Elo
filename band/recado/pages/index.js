import { DEVICE_WIDTH } from "../utils/config/device";
import { showCrash } from "../utils/crash";
import { followLaunch, go } from "../utils/nav";
import { ago } from "../utils/format";
import { openMemo, poll } from "../utils/cache";
import { createList, syncRows } from "../utils/rows";

const { messageBuilder } = getApp()._options.globalData;

const W = DEVICE_WIDTH; // 194 on Band 7
const TOP = 30; // clear of the rounded top edge
const LIST_Y = TOP + 40;
const ROW_H = 70;
const GAP = 6;
const BG = 0x1c1c1e;
const BG_PRESSED = 0x3a3a3c;
const ACCENT = 0x5ac8fa;
const REFRESH_S = 15;
// A saved list older than this is not shown: chats read on the phone leave it.
const CACHE_MAX_MS = 2 * 60 * 1000;
// Which app a chat came from: its icon (assets/band7/apps, made by
// tools/make_app_icons.py), or a letter in its color when the icon is missing.
const APPS = {
  wa: { letter: "W", color: 0x25d366 },
  tg: { letter: "T", color: 0x2aabee },
  ig: { letter: "I", color: 0xe1306c },
  dc: { letter: "D", color: 0x5865f2 },
};
const ICONS = ["wa", "tg", "ig", "dc"];
const BADGE = 22;
const NAME_X = 14 + BADGE + 6;
const EMPTY = "Você não tem novas mensagens.\n\nAs conversas aparecem aqui quando chega uma mensagem no WhatsApp, Telegram, Instagram ou Discord.";

const ROW = {
  parts: [
    ["bg", hmUI.widget.BUTTON],
    ["dot", hmUI.widget.FILL_RECT],
    ["letter", hmUI.widget.TEXT],
    ["icon", hmUI.widget.IMG],
    ["name", hmUI.widget.TEXT],
    ["last", hmUI.widget.TEXT],
    ["pill", hmUI.widget.FILL_RECT],
    ["count", hmUI.widget.TEXT],
  ],
  tapParts: ["letter", "icon", "name", "last"],
  open: (c) => go("pages/chat", { key: c.key, title: c.title }),
  view(c, i, row) {
    const y = LIST_Y + i * (ROW_H + GAP);
    const app = APPS[c.app] || APPS.wa;
    const unread = !!c.unread;
    const icon = ICONS.indexOf(c.app) >= 0;
    return {
      bg: {
        x: 6, y, w: W - 12, h: ROW_H, radius: 12, text: "",
        normal_color: BG, press_color: BG_PRESSED, click_func: row.tap,
      },
      icon: { hidden: !icon, x: 14, y: y + 5, w: BADGE, h: BADGE, src: "apps/" + (icon ? c.app : "wa") + ".png" },
      dot: { hidden: icon, x: 14, y: y + 5, w: BADGE, h: BADGE, radius: BADGE / 2, color: app.color },
      letter: {
        hidden: icon, x: 14, y: y + 5, w: BADGE, h: BADGE, color: 0xffffff, text_size: 13,
        align_h: hmUI.align.CENTER_H, align_v: hmUI.align.CENTER_V, text: app.letter,
      },
      name: {
        x: NAME_X, y: y + 4, w: W - 14 - NAME_X - (unread ? 34 : 0), h: 24,
        color: unread ? 0xffffff : 0xcccccc, text_size: 17,
        align_h: hmUI.align.LEFT, align_v: hmUI.align.CENTER_V,
        text_style: hmUI.text_style.ELLIPSIS, text: c.title,
      },
      last: {
        x: 14, y: y + 30, w: W - 28, h: 36,
        color: 0x888888, text_size: 14,
        align_h: hmUI.align.LEFT, align_v: hmUI.align.TOP,
        text_style: hmUI.text_style.WRAP,
        text: ago(c.now - c.ts) + " · " + (c.last || "").replace(/\s+/g, " "),
      },
      pill: { hidden: !unread, x: W - 44, y: y + 6, w: 28, h: 20, radius: 10, color: ACCENT },
      count: {
        hidden: !unread, x: W - 44, y: y + 6, w: 28, h: 20, color: 0x000000, text_size: 13,
        align_h: hmUI.align.CENTER_H, align_v: hmUI.align.CENTER_V,
        text: c.unread > 99 ? "99" : String(c.unread || ""),
      },
    };
  },
};

/** WhatsApp, Telegram, Instagram and Discord conversations seen by the Elo app, most recent first. */
Page({
  state: { destroyed: false, list: null, memo: null, empty: null, tick: null },

  build() {
    this.state.destroyed = false;
    try {
      const st = this.state;
      st.list = createList();
      st.memo = openMemo("chats", "", CACHE_MAX_MS);
      hmUI.createWidget(hmUI.widget.TEXT, {
        x: 8, y: TOP, w: W - 16, h: 30, color: 0xffffff, text_size: 20,
        align_h: hmUI.align.CENTER_H, align_v: hmUI.align.CENTER_V, text: "Conversas",
      });
      st.empty = hmUI.createWidget(hmUI.widget.TEXT, {
        x: 10, y: TOP + 50, w: W - 20, h: 160, color: 0x888888, text_size: 15,
        align_h: hmUI.align.CENTER_H, align_v: hmUI.align.TOP,
        text_style: hmUI.text_style.WRAP, text: st.memo.last ? "" : "Carregando...",
      });
      // Last list seen, right away; the phone's answer replaces it.
      if (st.memo.last) this.draw(Object.assign({}, st.memo.last, { now: Date.now() }));
      this.refresh();
      followLaunch();
      st.tick = timer.createTimer(REFRESH_S * 1000, REFRESH_S * 1000, () => this.refresh());
    } catch (e) {
      showCrash("index", e);
    }
  },

  onDestroy() {
    this.state.destroyed = true;
    if (this.state.tick) timer.stopTimer(this.state.tick);
  },

  refresh() {
    poll(this, messageBuilder, "CHATS", {}, this.state.memo)
      .then((res) => this.draw(res))
      .catch((e) => {
        if (!this.state.list.rows.length) this.state.empty.setProperty(hmUI.prop.TEXT, "Elo indisponível\n" + String(e).slice(0, 60));
      });
  },

  draw(res) {
    const st = this.state;
    const chats = (res.chats || []).map((c) => Object.assign({ now: res.now }, c));
    st.empty.setProperty(hmUI.prop.TEXT, chats.length ? "" : EMPTY);
    syncRows(this, st.list, chats, ROW);
  },
});
