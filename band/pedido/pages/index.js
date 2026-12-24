import { DEVICE_WIDTH } from "../utils/config/device";
import { showCrash } from "../utils/crash";
import { followLaunch, go } from "../utils/nav";
import { ago } from "../utils/format";
import { appBadge } from "../utils/apps";
import { openMemo, poll } from "../utils/cache";
import { createList, setOnce, syncRows } from "../utils/rows";

const { messageBuilder } = getApp()._options.globalData;

const W = DEVICE_WIDTH; // 194 on Band 7
const TOP = 30; // clear of the rounded top edge
const ROW_H = 88;
const GAP = 6;
const BG = 0x1c1c1e;
const BG_PRESSED = 0x3a3a3c;
const ACCENT = 0xffa726;
const REFRESH_S = 10;
const BADGE = 20;
const LIST_Y = TOP + 40;
const HEAD_X = 14 + BADGE + 6;
const BAR_W = W - 28;
const EMPTY = "Nada em andamento.\n\nPedidos do iFood, corridas da Uber e da 99, entregas do Mercado Livre e de outros apps aparecem aqui enquanto estão a caminho.";

const ROW = {
  parts: [
    ["bg", hmUI.widget.BUTTON],
    ["dot", hmUI.widget.FILL_RECT],
    ["letter", hmUI.widget.TEXT],
    ["head", hmUI.widget.TEXT],
    ["status", hmUI.widget.TEXT],
    ["track", hmUI.widget.FILL_RECT],
    ["fill", hmUI.widget.FILL_RECT],
  ],
  tapParts: ["letter", "head", "status"],
  open: (o) => go("pages/order", { key: o.key }),
  view(o, i, row) {
    const y = LIST_Y + i * (ROW_H + GAP);
    const b = appBadge(o.app);
    const bar = !(o.active && o.progress >= 0);
    const barY = y + ROW_H - 10;
    return {
      bg: {
        x: 6, y, w: W - 12, h: ROW_H, radius: 12, text: "",
        normal_color: BG, press_color: BG_PRESSED, click_func: row.tap,
      },
      dot: { x: 14, y: y + 7, w: BADGE, h: BADGE, radius: BADGE / 2, color: b.color },
      letter: {
        x: 14, y: y + 7, w: BADGE, h: BADGE, color: b.ink,
        text_size: b.letter.length > 1 ? Math.round(BADGE * 0.5) : Math.round(BADGE * 0.62),
        align_h: hmUI.align.CENTER_H, align_v: hmUI.align.CENTER_V, text: b.letter,
      },
      head: {
        x: HEAD_X, y: y + 5, w: W - 14 - HEAD_X, h: 24,
        color: o.active ? 0xcccccc : 0x777777, text_size: 14,
        align_h: hmUI.align.LEFT, align_v: hmUI.align.CENTER_V,
        text_style: hmUI.text_style.ELLIPSIS,
        text: o.label + " · " + (o.active ? ago(o.now - o.ts) : "encerrado"),
      },
      status: {
        x: 14, y: y + 32, w: W - 28, h: 42,
        color: o.active ? 0xffffff : 0x888888, text_size: 16,
        align_h: hmUI.align.LEFT, align_v: hmUI.align.TOP,
        text_style: hmUI.text_style.WRAP,
        text: (o.title || o.text || "").replace(/\s+/g, " "),
      },
      track: { hidden: bar, x: 14, y: barY, w: BAR_W, h: 4, radius: 2, color: 0x3a3a3c },
      fill: {
        hidden: bar, x: 14, y: barY, w: Math.max(4, Math.round((BAR_W * (o.progress || 0)) / 100)), h: 4,
        radius: 2, color: ACCENT,
      },
    };
  },
};


/** Orders and rides followed by Elo: open ones first, then the ones that ended. */
Page({
  state: { destroyed: false, list: null, memo: null, shown: {}, empty: null, tick: null },

  build() {
    this.state.destroyed = false;
    try {
      const st = this.state;
      st.list = createList();
      st.memo = openMemo("list");
      hmUI.createWidget(hmUI.widget.TEXT, {
        x: 8, y: TOP, w: W - 16, h: 30, color: 0xffffff, text_size: 20,
        align_h: hmUI.align.CENTER_H, align_v: hmUI.align.CENTER_V, text: "Pedidos",
      });
      st.empty = hmUI.createWidget(hmUI.widget.TEXT, {
        x: 10, y: TOP + 50, w: W - 20, h: 180, color: 0x888888, text_size: 15,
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
    poll(this, messageBuilder, "LIST", {}, this.state.memo)
      .then((res) => this.draw(res))
      .catch((e) => {
        if (!this.state.list.rows.length) this.state.empty.setProperty(hmUI.prop.TEXT, "Elo indisponível\n" + String(e).slice(0, 60));
      });
  },

  draw(res) {
    const st = this.state;
    const orders = (res.orders || []).map((o) => Object.assign({ now: res.now }, o));
    setOnce(st.shown, "empty", st.empty, hmUI.prop.TEXT, orders.length ? "" : EMPTY);
    syncRows(this, st.list, orders, ROW);
  },
});
