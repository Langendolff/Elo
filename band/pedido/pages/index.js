import { DEVICE_WIDTH } from "../utils/config/device";
import { showCrash } from "../utils/crash";
import { followLaunch, go } from "../utils/nav";
import { ago, pageRequest } from "../utils/format";
import { drawBadge, drawProgress } from "../utils/apps";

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

/** Orders and rides followed by Elo: open ones first, then the ones that ended. */
Page({
  state: { destroyed: false, rows: [], key: null, empty: null, tick: null },

  build() {
    this.state.destroyed = false;
    try {
      hmUI.createWidget(hmUI.widget.TEXT, {
        x: 8, y: TOP, w: W - 16, h: 30, color: 0xffffff, text_size: 20,
        align_h: hmUI.align.CENTER_H, align_v: hmUI.align.CENTER_V, text: "Pedidos",
      });
      this.state.empty = hmUI.createWidget(hmUI.widget.TEXT, {
        x: 10, y: TOP + 50, w: W - 20, h: 180, color: 0x888888, text_size: 15,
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
    pageRequest(this, messageBuilder, "LIST")
      .then((res) => this.draw(res))
      .catch((e) => this.state.empty.setProperty(hmUI.prop.TEXT, "Elo indisponível\n" + String(e).slice(0, 60)));
  },

  draw(res) {
    const st = this.state;
    const orders = res.orders || [];
    // Rebuild only when something changed (or a minute passed, for the "ago"), so the scroll position stays.
    const key = Math.floor(res.now / 60000) + "#" +
      orders.map((o) => o.key + o.ts + "/" + o.active + "/" + o.progress).join("|");
    if (key === st.key) return;
    st.key = key;
    st.rows.forEach((w) => hmUI.deleteWidget(w));
    st.rows = [];
    st.empty.setProperty(hmUI.prop.TEXT, orders.length ? "" :
      "Nada em andamento.\n\nPedidos do iFood, corridas da Uber e da 99, entregas do Mercado Livre e de outros apps aparecem aqui enquanto estão a caminho.");

    const add = (type, o) => {
      const w = hmUI.createWidget(type, o);
      st.rows.push(w);
      return w;
    };
    let y = TOP + 40;
    orders.forEach((o) => {
      const open = () => go("pages/order", { key: o.key });
      add(hmUI.widget.BUTTON, {
        x: 6, y, w: W - 12, h: ROW_H, radius: 12, text: "",
        normal_color: BG, press_color: BG_PRESSED, click_func: open,
      });
      const badge = drawBadge(add, o.app, 14, y + 7, BADGE);
      const headX = 14 + BADGE + 6;
      const head = add(hmUI.widget.TEXT, {
        x: headX, y: y + 5, w: W - 14 - headX, h: 24,
        color: o.active ? 0xcccccc : 0x777777, text_size: 14,
        align_h: hmUI.align.LEFT, align_v: hmUI.align.CENTER_V,
        text_style: hmUI.text_style.ELLIPSIS,
        text: o.label + " · " + (o.active ? ago(res.now - o.ts) : "encerrado"),
      });
      const status = add(hmUI.widget.TEXT, {
        x: 14, y: y + 32, w: W - 28, h: 42,
        color: o.active ? 0xffffff : 0x888888, text_size: 16,
        align_h: hmUI.align.LEFT, align_v: hmUI.align.TOP,
        text_style: hmUI.text_style.WRAP,
        text: (o.title || o.text || "").replace(/\s+/g, " "),
      });
      [badge, head, status].forEach((w) => w.addEventListener(hmUI.event.CLICK_UP, open));
      if (o.active && o.progress >= 0) drawProgress(add, 14, y + ROW_H - 10, W - 28, o.progress, ACCENT);
      y += ROW_H + GAP;
    });
  },
});
