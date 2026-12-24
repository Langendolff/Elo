import { DEVICE_WIDTH } from "../utils/config/device";
import { showCrash } from "../utils/crash";
import { ago, pageRequest } from "../utils/format";
import { BAND_APPS, drawBadge } from "../utils/apps";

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
const BADGE = 20;
const OPEN_GAP_MS = 1500; // one launch per tap; a second startApp on the way out can crash

/**
 * Messages, orders and Claude Code events seen by Elo, newest first. A tap opens
 * the band app that shows it (Recado, Pedido, Claude), right on that item.
 */
Page({
  state: { destroyed: false, rows: [], key: null, empty: null, tick: null, opening: 0 },

  build() {
    this.state.destroyed = false;
    try {
      hmUI.createWidget(hmUI.widget.TEXT, {
        x: 8, y: TOP, w: W - 16, h: 30, color: 0xffffff, text_size: 20,
        align_h: hmUI.align.CENTER_H, align_v: hmUI.align.CENTER_V, text: "Avisos",
      });
      this.state.empty = hmUI.createWidget(hmUI.widget.TEXT, {
        x: 10, y: TOP + 50, w: W - 20, h: 200, color: 0x888888, text_size: 15,
        align_h: hmUI.align.CENTER_H, align_v: hmUI.align.TOP,
        text_style: hmUI.text_style.WRAP, text: "Carregando...",
      });
      this.refresh();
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
      .then(() => {
        this.state.key = null;
        this.refresh();
      })
      .catch(() => {});
  },

  draw(res) {
    const st = this.state;
    const items = res.items || [];
    // Rebuild only when something changed (or a minute passed, for the "ago"), so the scroll position stays.
    const key = Math.floor(res.now / 60000) + "#" +
      items.map((i) => i.id + i.ts + "/" + i.read + "/" + i.count).join("|");
    if (key === st.key) return;
    st.key = key;
    st.rows.forEach((w) => hmUI.deleteWidget(w));
    st.rows = [];
    st.empty.setProperty(hmUI.prop.TEXT, items.length ? "" :
      "Nenhum aviso.\n\nMensagens do Recado, mudanças do Pedido e avisos do Claude aparecem aqui. Tocar num aviso abre o app certo.");

    const add = (type, o) => {
      const w = hmUI.createWidget(type, o);
      st.rows.push(w);
      return w;
    };
    let y = TOP + 40;
    items.forEach((it) => {
      const open = () => this.open(it);
      add(hmUI.widget.BUTTON, {
        x: 6, y, w: W - 12, h: ROW_H, radius: 12, text: "",
        normal_color: it.read ? BG_READ : BG, press_color: BG_PRESSED, click_func: open,
      });
      const badge = drawBadge(add, it, 14, y + 7, BADGE);
      const nameX = 14 + BADGE + 6;
      const pill = !it.read && it.count > 1;
      const name = add(hmUI.widget.TEXT, {
        x: nameX, y: y + 5, w: W - 14 - nameX - (pill ? 34 : 0), h: 24,
        color: it.read ? 0x999999 : 0xffffff, text_size: 16,
        align_h: hmUI.align.LEFT, align_v: hmUI.align.CENTER_V,
        text_style: hmUI.text_style.ELLIPSIS, text: it.title,
      });
      const body = add(hmUI.widget.TEXT, {
        x: 14, y: y + 32, w: W - 28, h: 38,
        color: it.read ? 0x666666 : 0x999999, text_size: 14,
        align_h: hmUI.align.LEFT, align_v: hmUI.align.TOP,
        text_style: hmUI.text_style.WRAP,
        text: ago(res.now - it.ts) + (it.text ? " · " + it.text.replace(/\s+/g, " ") : ""),
      });
      [badge, name, body].forEach((w) => w.addEventListener(hmUI.event.CLICK_UP, open));
      if (pill) {
        add(hmUI.widget.FILL_RECT, { x: W - 44, y: y + 7, w: 28, h: 20, radius: 10, color: ACCENT });
        add(hmUI.widget.TEXT, {
          x: W - 44, y: y + 7, w: 28, h: 20, color: 0x000000, text_size: 13,
          align_h: hmUI.align.CENTER_H, align_v: hmUI.align.CENTER_V,
          text: it.count > 99 ? "99" : String(it.count),
        });
      } else if (!it.read) {
        add(hmUI.widget.FILL_RECT, { x: W - 24, y: y + 13, w: 8, h: 8, radius: 4, color: ACCENT });
      }
      y += ROW_H + GAP;
    });
    if (items.length) {
      add(hmUI.widget.BUTTON, {
        x: 30, y: y + 6, w: W - 60, h: 40, radius: 20, text: "Limpar tudo", text_size: 15,
        color: 0xffffff, normal_color: 0x2c2c2e, press_color: BG_PRESSED,
        click_func: () => this.clearAll(),
      });
      // Room to scroll the last row clear of the rounded bottom edge.
      add(hmUI.widget.FILL_RECT, { x: 0, y: y + 60, w: 1, h: 30, color: 0x000000 });
    }
  },
});
