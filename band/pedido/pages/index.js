import { DEVICE_WIDTH } from "../utils/config/device";
import { showCrash } from "../utils/crash";
import { followLaunch, go } from "../utils/nav";
import { ago } from "../utils/format";
import { ICON_SIZE, appBadge, appIcon, appTint, corner } from "../utils/apps";
import { openMemo, poll } from "../utils/cache";
import { createList, setOnce, syncRows } from "../utils/rows";

const { messageBuilder } = getApp()._options.globalData;

const W = DEVICE_WIDTH; // 194 on Band 7
const TOP = 30; // clear of the rounded top edge
const ROW_H = 104;
const GAP = 8;
const BG = 0x1c1c1e;
const BG_PRESSED = 0x3a3a3c;
const TRACK = 0x3a3a3c;
const REFRESH_S = 10;
// A saved list older than this is not shown: orders end or go away on the phone.
const CACHE_MAX_MS = 2 * 60 * 1000;
const BADGE = ICON_SIZE;
const LIST_Y = TOP + 40;
const IN = 14; // inner margin of a card
const BAR_W = W - 2 * IN;
const SEG_GAP = 4;
const SEG_W = Math.floor((BAR_W - 3 * SEG_GAP) / 4);
const EMPTY = "Nada em andamento.\n\nPedidos do iFood, corridas da Uber e da 99, entregas do Mercado Livre e de outros apps aparecem aqui enquanto estão a caminho.";

const SEGS = ["seg0", "seg1", "seg2", "seg3"];

const ROW = {
  parts: [
    ["bg", hmUI.widget.BUTTON],
    ["dot", hmUI.widget.FILL_RECT],
    ["letter", hmUI.widget.TEXT],
    ["icon", hmUI.widget.IMG],
    ["name", hmUI.widget.TEXT],
    ["corner", hmUI.widget.TEXT],
    ["status", hmUI.widget.TEXT],
    ["track", hmUI.widget.FILL_RECT],
    ["fill", hmUI.widget.FILL_RECT],
  ].concat(SEGS.map((k) => [k, hmUI.widget.FILL_RECT])),
  tapParts: ["letter", "icon", "name", "corner", "status"],
  open: (o) => go("pages/order", { key: o.key }),
  view(o, i, row) {
    const y = LIST_Y + i * (ROW_H + GAP);
    const b = appBadge(o.app);
    const tint = appTint(o.app);
    const c = corner(Object.assign({ ago: ago(o.now - o.ts) }, o));
    const live = o.active && o.stage !== -1;
    const hasProgress = live && o.progress >= 0;
    const hasStages = live && !hasProgress && o.stage > 0;
    const barY = y + ROW_H - 14;
    const src = appIcon(o.app, live);
    const v = {
      bg: {
        x: 6, y, w: W - 12, h: ROW_H, radius: 14, text: "",
        normal_color: BG, press_color: BG_PRESSED, click_func: row.tap,
      },
      icon: { hidden: !src, x: IN, y: y + 8, w: BADGE, h: BADGE, src: src || "apps/ifood.png" },
      dot: { hidden: !!src, x: IN, y: y + 8, w: BADGE, h: BADGE, radius: BADGE / 2, color: live ? b.color : 0x48484a },
      letter: {
        hidden: !!src, x: IN, y: y + 8, w: BADGE, h: BADGE, color: live ? b.ink : 0xaaaaaa,
        text_size: b.letter.length > 1 ? Math.round(BADGE * 0.5) : Math.round(BADGE * 0.62),
        align_h: hmUI.align.CENTER_H, align_v: hmUI.align.CENTER_V, text: b.letter,
      },
      name: {
        x: IN + BADGE + 6, y: y + 8, w: W - 2 * IN - BADGE - 6 - 84, h: BADGE,
        color: live ? 0xbbbbbb : 0x777777, text_size: 15,
        align_h: hmUI.align.LEFT, align_v: hmUI.align.CENTER_V,
        text_style: hmUI.text_style.ELLIPSIS, text: o.label,
      },
      corner: {
        x: W - IN - 80, y: y + 8, w: 80, h: BADGE, color: c.color, text_size: 15,
        align_h: hmUI.align.RIGHT, align_v: hmUI.align.CENTER_V,
        text_style: hmUI.text_style.ELLIPSIS, text: c.text,
      },
      status: {
        x: IN, y: y + 40, w: W - 2 * IN, h: 44,
        color: live ? 0xffffff : 0x888888, text_size: 16,
        align_h: hmUI.align.LEFT, align_v: hmUI.align.TOP,
        text_style: hmUI.text_style.WRAP,
        text: (o.title || o.text || "").replace(/\s+/g, " "),
      },
      track: { hidden: !hasProgress, x: IN, y: barY, w: BAR_W, h: 4, radius: 2, color: TRACK },
      fill: {
        hidden: !hasProgress, x: IN, y: barY, w: Math.max(4, Math.round((BAR_W * (o.progress || 0)) / 100)), h: 4,
        radius: 2, color: tint,
      },
    };
    SEGS.forEach((k, s) => {
      v[k] = {
        hidden: !hasStages, x: IN + s * (SEG_W + SEG_GAP), y: barY, w: SEG_W, h: 4, radius: 2,
        color: s < o.stage ? tint : TRACK,
      };
    });
    return v;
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
      st.memo = openMemo("list", "", CACHE_MAX_MS);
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
