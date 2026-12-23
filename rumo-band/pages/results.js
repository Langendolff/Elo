import { DEVICE_WIDTH } from "../utils/config/device";
import { showCrash } from "../utils/crash";
import { go } from "../utils/nav";
import { pageRequest, parseParam } from "../utils/format";
import { dist } from "../utils/geo";

const { messageBuilder } = getApp()._options.globalData;

const W = DEVICE_WIDTH;
const TOP = 30;
const ROW_H = 62;
const GAP = 6;
const BG = 0x1c1c1e;
const BG_PRESSED = 0x3a3a3c;

/** Search results from OsmAnd's offline maps. Param: { q } */
Page({
  state: { destroyed: false, q: "", msg: null, starting: false },

  onInit(param) {
    this.state.q = parseParam(param).q || "";
  },

  build() {
    this.state.destroyed = false;
    try {
      hmUI.createWidget(hmUI.widget.TEXT, {
        x: 8, y: TOP, w: W - 16, h: 28, color: 0xffffff, text_size: 18,
        align_h: hmUI.align.CENTER_H, align_v: hmUI.align.CENTER_V,
        text_style: hmUI.text_style.ELLIPSIS, text: "“" + this.state.q + "”",
      });
      this.state.msg = hmUI.createWidget(hmUI.widget.TEXT, {
        x: 10, y: TOP + 36, w: W - 20, h: 60, color: 0x888888, text_size: 15,
        align_h: hmUI.align.CENTER_H, align_v: hmUI.align.TOP,
        text_style: hmUI.text_style.WRAP, text: "Buscando no mapa...",
      });
      pageRequest(this, messageBuilder, "SEARCH", { q: this.state.q })
        .then((res) => this.draw(res.results || []))
        .catch((e) => this.state.msg.setProperty(hmUI.prop.TEXT, String(e).replace("Error: ", "")));
    } catch (e) {
      showCrash("results", e);
    }
  },

  onDestroy() {
    this.state.destroyed = true;
  },

  draw(results) {
    const st = this.state;
    if (!results.length) {
      st.msg.setProperty(hmUI.prop.TEXT, "Nada encontrado.\nTente outro nome.");
      return;
    }
    st.msg.setProperty(hmUI.prop.TEXT, "");
    let y = TOP + 36;
    results.forEach((r) => {
      const open = () => this.start(r);
      hmUI.createWidget(hmUI.widget.BUTTON, {
        x: 6, y, w: W - 12, h: ROW_H, radius: 12, text: "",
        normal_color: BG, press_color: BG_PRESSED, click_func: open,
      });
      const a = hmUI.createWidget(hmUI.widget.TEXT, {
        x: 14, y: y + 5, w: W - 28, h: 26, color: 0xffffff, text_size: 16,
        align_h: hmUI.align.LEFT, align_v: hmUI.align.CENTER_V,
        text_style: hmUI.text_style.ELLIPSIS, text: r.name,
      });
      const b = hmUI.createWidget(hmUI.widget.TEXT, {
        x: 14, y: y + 32, w: W - 28, h: 24, color: 0x888888, text_size: 13,
        align_h: hmUI.align.LEFT, align_v: hmUI.align.CENTER_V,
        text_style: hmUI.text_style.ELLIPSIS, text: [dist(r.distance), r.type].filter((x) => x).join(" · "),
      });
      a.addEventListener(hmUI.event.CLICK_UP, open);
      b.addEventListener(hmUI.event.CLICK_UP, open);
      y += ROW_H + GAP;
    });
  },

  start(r) {
    const st = this.state;
    if (st.starting) return;
    st.starting = true;
    st.msg.setProperty(hmUI.prop.TEXT, "Calculando rota...");
    pageRequest(this, messageBuilder, "GO", { lat: r.lat, lon: r.lon, name: r.name })
      .then(() => go("pages/nav"))
      .catch((e) => st.msg.setProperty(hmUI.prop.TEXT, String(e).replace("Error: ", "")))
      .then(() => { st.starting = false; });
  },
});
