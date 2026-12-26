import { DEVICE_WIDTH } from "../utils/config/device";
import { showCrash } from "../utils/crash";
import { ago, pageRequest } from "../utils/format";
import { BAND_APPS, badgeOf, iconOf } from "../utils/apps";
import { openMemo, poll } from "../utils/cache";
import { createList, setOnce, syncRows } from "../utils/rows";

const { messageBuilder } = getApp()._options.globalData;

const W = DEVICE_WIDTH; // 194 on Band 7
const TOP = 30; // clear of the rounded top edge
const ROW_H = 76;
const GAP = 6;
const BG = 0x1c1c1e;
const BG_READ = 0x121214;
const BG_PRESSED = 0x3a3a3c;
const ACCENT = 0xff5f87;
const REFRESH_S = 10;
// A saved list older than this is not shown: notices read on the phone leave it.
const CACHE_MAX_MS = 2 * 60 * 1000;
const BADGE = 22;
const OPEN_GAP_MS = 1500; // one launch per tap; a second startApp on the way out can crash
const LIST_Y = TOP + 40;
const NAME_X = 14 + BADGE + 6;
const EMPTY = "Nenhum aviso.\n\nMensagens do Recado, mudanças do Pedido e avisos do Claude aparecem aqui. Tocar num aviso abre o app certo.";

/** One row per notice; `open` is set by the page. */
function rowSpec(open) {
  return {
    parts: [
      ["bg", hmUI.widget.BUTTON],
      ["dot", hmUI.widget.FILL_RECT],
      ["letter", hmUI.widget.TEXT],
      ["icon", hmUI.widget.IMG],
      ["name", hmUI.widget.TEXT],
      ["body", hmUI.widget.TEXT],
      ["pill", hmUI.widget.FILL_RECT],
      ["count", hmUI.widget.TEXT],
      ["unread", hmUI.widget.FILL_RECT],
    ],
    tapParts: ["letter", "icon", "name", "body"],
    open,
    view(it, i, row) {
      const y = LIST_Y + i * (ROW_H + GAP);
      const b = badgeOf(it);
      const pill = !it.read && it.count > 1;
      const src = iconOf(it);
      return {
        bg: {
          x: 6, y, w: W - 12, h: ROW_H, radius: 12, text: "",
          normal_color: it.read ? BG_READ : BG, press_color: BG_PRESSED, click_func: row.tap,
        },
        icon: { hidden: !src, x: 14, y: y + 6, w: BADGE, h: BADGE, src: src || "apps/wa.png" },
        dot: { hidden: !!src, x: 14, y: y + 6, w: BADGE, h: BADGE, radius: BADGE / 2, color: b.color },
        letter: {
          hidden: !!src, x: 14, y: y + 6, w: BADGE, h: BADGE, color: b.ink,
          text_size: b.letter.length > 1 ? Math.round(BADGE * 0.5) : Math.round(BADGE * 0.62),
          align_h: hmUI.align.CENTER_H, align_v: hmUI.align.CENTER_V, text: b.letter,
        },
        name: {
          x: NAME_X, y: y + 5, w: W - 14 - NAME_X - (pill ? 34 : 0), h: 24,
          color: it.read ? 0x999999 : 0xffffff, text_size: 16,
          align_h: hmUI.align.LEFT, align_v: hmUI.align.CENTER_V,
          text_style: hmUI.text_style.ELLIPSIS, text: it.title,
        },
        body: {
          x: 14, y: y + 32, w: W - 28, h: 38,
          color: it.read ? 0x666666 : 0x999999, text_size: 14,
          align_h: hmUI.align.LEFT, align_v: hmUI.align.TOP,
          text_style: hmUI.text_style.WRAP,
          text: ago(it.now - it.ts) + (it.text ? " · " + it.text.replace(/\s+/g, " ") : ""),
        },
        pill: { hidden: !pill, x: W - 44, y: y + 7, w: 28, h: 20, radius: 10, color: ACCENT },
        count: {
          hidden: !pill, x: W - 44, y: y + 7, w: 28, h: 20, color: 0x000000, text_size: 13,
          align_h: hmUI.align.CENTER_H, align_v: hmUI.align.CENTER_V,
          text: it.count > 99 ? "99" : String(it.count || ""),
        },
        unread: { hidden: it.read || pill, x: W - 24, y: y + 13, w: 8, h: 8, radius: 4, color: ACCENT },
      };
    },
  };
}

/**
 * Messages, orders and Claude Code events seen by Elo, newest first. A tap opens
 * the band app that shows it (Recado, Pedido, Claude), right on that item.
 */
Page({
  state: {
    destroyed: false, list: null, spec: null, memo: null, empty: null, clear: null, pad: null,
    shown: {}, tick: null, opening: 0,
  },

  build() {
    this.state.destroyed = false;
    try {
      const st = this.state;
      st.list = createList();
      st.spec = rowSpec((it) => this.open(it));
      st.memo = openMemo("list", "", CACHE_MAX_MS);
      hmUI.createWidget(hmUI.widget.TEXT, {
        x: 8, y: TOP, w: W - 16, h: 30, color: 0xffffff, text_size: 20,
        align_h: hmUI.align.CENTER_H, align_v: hmUI.align.CENTER_V, text: "Avisos",
      });
      st.empty = hmUI.createWidget(hmUI.widget.TEXT, {
        x: 10, y: TOP + 50, w: W - 20, h: 200, color: 0x888888, text_size: 15,
        align_h: hmUI.align.CENTER_H, align_v: hmUI.align.TOP,
        text_style: hmUI.text_style.WRAP, text: st.memo.last ? "" : "Carregando...",
      });
      // Last list seen, right away; the phone's answer replaces it.
      if (st.memo.last) this.draw(Object.assign({}, st.memo.last, { now: Date.now() }));
      this.refresh();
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

  /** Asks Elo where the item goes (marking it read), then launches that band app. */
  open(item) {
    const st = this.state;
    const t = Date.now();
    if (t - st.opening < OPEN_GAP_MS) return;
    st.opening = t;
    const appid = BAND_APPS[item.src];
    if (!appid) return;
    pageRequest(this, messageBuilder, "OPEN", { id: item.id })
      .then((res) => {
        hmApp.startApp({ appid, url: "pages/index", param: JSON.stringify(res.launch || {}) });
      })
      .catch((e) => {
        st.opening = 0;
        st.empty.setProperty(hmUI.prop.TEXT, String(e.message || e).slice(0, 80));
      });
  },

  clearAll() {
    pageRequest(this, messageBuilder, "CLEAR")
      .then(() => this.refresh())
      .catch(() => {});
  },

  draw(res) {
    const st = this.state;
    const items = (res.items || []).map((it) => Object.assign({ now: res.now }, it));
    setOnce(st.shown, "empty", st.empty, hmUI.prop.TEXT, items.length ? "" : EMPTY);
    syncRows(this, st.list, items, st.spec);

    // "Limpar tudo" under the last row, and room to scroll it clear of the rounded bottom edge.
    const y = LIST_Y + items.length * (ROW_H + GAP);
    const clear = {
      x: 30, y: y + 6, w: W - 60, h: 40, radius: 20, text: "Limpar tudo", text_size: 15,
      color: 0xffffff, normal_color: 0x2c2c2e, press_color: BG_PRESSED,
      click_func: () => this.clearAll(),
    };
    const pad = { x: 0, y: y + 60, w: 1, h: 30, color: 0x000000 };
    if (!st.clear) {
      st.clear = hmUI.createWidget(hmUI.widget.BUTTON, clear);
      st.pad = hmUI.createWidget(hmUI.widget.FILL_RECT, pad);
    } else if (st.shown.y !== y) {
      st.clear.setProperty(hmUI.prop.MORE, clear);
      st.pad.setProperty(hmUI.prop.MORE, pad);
    }
    st.shown.y = y;
    setOnce(st.shown, "clearVisible", st.clear, hmUI.prop.VISIBLE, items.length > 0);
  },
});
