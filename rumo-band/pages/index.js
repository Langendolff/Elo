import { DEVICE_WIDTH } from "../utils/config/device";
import { showCrash } from "../utils/crash";
import { go } from "../utils/nav";
import { pageRequest } from "../utils/format";
import { dist } from "../utils/geo";

const { messageBuilder } = getApp()._options.globalData;

const W = DEVICE_WIDTH; // 194 on Band 7
const TOP = 30;
const ROW_H = 58;
const GAP = 6;
const BG = 0x1c1c1e;
const BG_PRESSED = 0x3a3a3c;
const ACCENT = 0x3cd28c;

/** Rumo home: resume navigation, saved places, search. */
Page({
  state: { destroyed: false, msg: null, rows: [], starting: false },

  build() {
    this.state.destroyed = false;
    try {
      hmUI.createWidget(hmUI.widget.TEXT, {
        x: 8, y: TOP, w: W - 16, h: 30, color: 0xffffff, text_size: 20,
        align_h: hmUI.align.CENTER_H, align_v: hmUI.align.CENTER_V, text: "Para onde?",
      });
      this.state.msg = hmUI.createWidget(hmUI.widget.TEXT, {
        x: 10, y: TOP + 40, w: W - 20, h: 60, color: 0x888888, text_size: 15,
        align_h: hmUI.align.CENTER_H, align_v: hmUI.align.TOP,
        text_style: hmUI.text_style.WRAP, text: "Carregando...",
      });
      this.load();
    } catch (e) {
      showCrash("index", e);
    }
  },

  onDestroy() {
    this.state.destroyed = true;
  },

  load() {
    Promise.all([
      pageRequest(this, messageBuilder, "STATUS").catch((e) => ({ error: String(e) })),
      pageRequest(this, messageBuilder, "PLACES").catch(() => ({ places: [] })),
    ]).then(([status, places]) => this.draw(status, places.places || []));
  },

  add(type, o) {
    const w = hmUI.createWidget(type, o);
    this.state.rows.push(w);
    return w;
  },

  row(y, title, sub, onClick, accent) {
    this.add(hmUI.widget.BUTTON, {
      x: 6, y, w: W - 12, h: ROW_H, radius: 12, text: "",
      normal_color: accent ? 0x1f5c42 : BG, press_color: accent ? 0x2a7a58 : BG_PRESSED, click_func: onClick,
    });
    const a = this.add(hmUI.widget.TEXT, {
      x: 14, y: y + 6, w: W - 28, h: 24, color: 0xffffff, text_size: 17,
      align_h: hmUI.align.LEFT, align_v: hmUI.align.CENTER_V,
      text_style: hmUI.text_style.ELLIPSIS, text: title,
    });
    const b = this.add(hmUI.widget.TEXT, {
      x: 14, y: y + 30, w: W - 28, h: 22, color: accent ? 0xb8f0d4 : 0x888888, text_size: 14,
      align_h: hmUI.align.LEFT, align_v: hmUI.align.CENTER_V,
      text_style: hmUI.text_style.ELLIPSIS, text: sub,
    });
    a.addEventListener(hmUI.event.CLICK_UP, onClick);
    b.addEventListener(hmUI.event.CLICK_UP, onClick);
  },

  draw(status, places) {
    const st = this.state;
    st.msg.setProperty(hmUI.prop.TEXT, "");
    let y = TOP + 40;
    if (status.error) {
      st.msg.setProperty(hmUI.prop.TEXT, String(status.error).replace("Error: ", ""));
      y += 64;
    } else if (status.navigating) {
      this.row(y, "Continuar rota", status.dest || "Destino", () => go("pages/nav"), true);
      y += ROW_H + GAP;
    }
    places.forEach((p) => {
      this.row(y, p.name, dist(p.distance) || " ", () => this.start(p));
      y += ROW_H + GAP;
    });
    if (!places.length && !status.error) {
      this.add(hmUI.widget.TEXT, {
        x: 10, y, w: W - 20, h: 60, color: 0x888888, text_size: 14,
        align_h: hmUI.align.CENTER_H, align_v: hmUI.align.CENTER_V,
        text_style: hmUI.text_style.WRAP, text: "Salve lugares no Elo (tela do Rumo) ou busque:",
      });
      y += 64;
    }
    this.add(hmUI.widget.BUTTON, {
      x: 20, y: y + 4, w: W - 40, h: 46, radius: 23, text: "Buscar", text_size: 18, color: 0x000000,
      normal_color: ACCENT, press_color: 0x9be8c2, click_func: () => go("pages/keyboard"),
    });
  },

  start(p) {
    const st = this.state;
    if (st.starting) return;
    st.starting = true;
    st.msg.setProperty(hmUI.prop.TEXT, "Calculando rota...");
    pageRequest(this, messageBuilder, "GO", { lat: p.lat, lon: p.lon, name: p.name })
      .then(() => go("pages/nav"))
      .catch((e) => st.msg.setProperty(hmUI.prop.TEXT, String(e).replace("Error: ", "")))
      .then(() => { st.starting = false; });
  },
});
