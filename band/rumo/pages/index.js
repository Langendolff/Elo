import { DEVICE_WIDTH } from "../utils/config/device";
import { showCrash } from "../utils/crash";
import { go } from "../utils/nav";
import { pageRequest } from "../utils/format";
import { loadCache, saveCache } from "../utils/cache";
import { dist, MODE_KEYS, MODES } from "../utils/geo";

const { messageBuilder } = getApp()._options.globalData;

const W = DEVICE_WIDTH; // 194 on Band 7
const TOP = 30;
const ROW_H = 58;
const GAP = 6;
const BG = 0x1c1c1e;
const BG_PRESSED = 0x3a3a3c;
const ACCENT = 0x3cd28c;
const CHIP_Y = TOP + 36;
const CHIP_H = 36;
const VIBE_Y = CHIP_Y + CHIP_H + 6;
const LIST_Y = VIBE_Y + CHIP_H + 10;

/** Rumo home: travel mode, vibration, resume navigation, saved places, search. */
Page({
  state: { destroyed: false, msg: null, rows: [], chips: [], starting: false, mode: "pedestrian", vibe: "simple", drawn: "" },

  build() {
    this.state.destroyed = false;
    try {
      hmUI.createWidget(hmUI.widget.TEXT, {
        x: 8, y: TOP, w: W - 16, h: 30, color: 0xffffff, text_size: 20,
        align_h: hmUI.align.CENTER_H, align_v: hmUI.align.CENTER_V, text: "Para onde?",
      });
      // Mode, vibration and places from the last opening, right away.
      const saved = loadCache("home");
      if (saved && saved.prefs) {
        this.state.mode = saved.prefs.mode || this.state.mode;
        this.state.vibe = saved.prefs.vibe || this.state.vibe;
      }
      this.drawChips();
      this.state.msg = hmUI.createWidget(hmUI.widget.TEXT, {
        x: 10, y: LIST_Y, w: W - 20, h: 60, color: 0x888888, text_size: 15,
        align_h: hmUI.align.CENTER_H, align_v: hmUI.align.TOP,
        text_style: hmUI.text_style.WRAP, text: saved ? "" : "Carregando...",
      });
      if (saved && saved.places) this.draw({}, saved.places);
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
      pageRequest(this, messageBuilder, "PREFS").catch(() => null),
    ]).then(([status, places, prefs]) => {
      if (this.state.destroyed) return;
      if (prefs) {
        const mode = prefs.mode || this.state.mode;
        const vibe = prefs.vibe || this.state.vibe;
        if (mode !== this.state.mode || vibe !== this.state.vibe) {
          this.state.mode = mode;
          this.state.vibe = vibe;
          this.drawChips();
        }
      }
      this.draw(status, places.places || []);
      if (!status.error) saveCache("home", { prefs: { mode: this.state.mode, vibe: this.state.vibe }, places: places.places || [] });
    });
  },

  /** A pé / Bike / Carro, and the vibration switch. Redrawn on every change. */
  drawChips() {
    const st = this.state;
    st.chips.forEach((w) => hmUI.deleteWidget(w));
    st.chips = [];
    const gap = 4;
    const cw = Math.floor((W - 12 - 2 * gap) / 3);
    MODE_KEYS.forEach((key, i) => {
      const on = st.mode === key;
      st.chips.push(hmUI.createWidget(hmUI.widget.BUTTON, {
        x: 6 + i * (cw + gap), y: CHIP_Y, w: cw, h: CHIP_H, radius: CHIP_H / 2,
        text: MODES[key].label, text_size: 15, color: on ? 0x000000 : 0xffffff,
        normal_color: on ? ACCENT : BG, press_color: on ? 0x9be8c2 : BG_PRESSED,
        click_func: () => this.setPref("mode", key),
      }));
    });
    const dir = st.vibe === "direction";
    st.chips.push(hmUI.createWidget(hmUI.widget.BUTTON, {
      x: 6, y: VIBE_Y, w: W - 12, h: CHIP_H, radius: CHIP_H / 2,
      text: dir ? "Vibra a direção" : "Vibração simples", text_size: 15,
      color: dir ? 0x000000 : 0xffffff,
      normal_color: dir ? ACCENT : BG, press_color: dir ? 0x9be8c2 : BG_PRESSED,
      click_func: () => this.setPref("vibe", dir ? "simple" : "direction"),
    }));
  },

  setPref(key, value) {
    const st = this.state;
    if (st[key] === value) return;
    st[key] = value;
    // Deleting the tapped button inside its own click hangs the Band 7.
    timer.createTimer(30, 0, () => { if (!st.destroyed) this.drawChips(); });
    if (key === "vibe") {
      try {
        hmUI.showToast({ text: value === "direction"
          ? "1 esquerda · 2 direita\n3 retorno · 4 rotatória" : "Uma vibração por curva" });
      } catch (e) {
        // no toast
      }
    }
    const saved = loadCache("home");
    if (saved) {
      saved.prefs = { mode: st.mode, vibe: st.vibe };
      saveCache("home", saved);
    }
    const params = {};
    params[key] = value;
    pageRequest(this, messageBuilder, "PREFS", params).catch(() => {});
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
    // Drawn again only when something changed (the saved list is drawn first).
    const drawn = JSON.stringify([status, places]);
    if (drawn === st.drawn) return;
    st.drawn = drawn;
    st.rows.forEach((w) => hmUI.deleteWidget(w));
    st.rows = [];
    st.msg.setProperty(hmUI.prop.TEXT, "");
    let y = LIST_Y;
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
    pageRequest(this, messageBuilder, "GO", { lat: p.lat, lon: p.lon, name: p.name, mode: st.mode })
      .then(() => go("pages/nav"))
      .catch((e) => st.msg.setProperty(hmUI.prop.TEXT, String(e).replace("Error: ", "")))
      .then(() => { st.starting = false; });
  },
});
