import { DEVICE_WIDTH } from "../utils/config/device";
import { showCrash } from "../utils/crash";
import { go } from "../utils/nav";

const logger = DeviceRuntimeCore.HmLogger.getLogger("band_remote_browse");
const { messageBuilder } = getApp()._options.globalData;

const W = DEVICE_WIDTH; // 194 on Band 7
const PAGE = 20;
const TOP = 72; // first row below the header
const ROW_H = 62;
const ROW_GAP = 6;
const BG = 0x1c1c1e;
const BG_PRESSED = 0x3a3a3c;
const ACCENT = 0xfc6950;
const ACCENT_PRESSED = 0xfeb4a8;

/**
 * Generic list page for one node of the current player's browse tree.
 * Param (JSON string): { id?: string, title?: string } — no id means the root.
 */
Page({
  state: {
    destroyed: false,
    id: "",
    title: "Biblioteca",
    offset: 0,
    total: 0,
    y: TOP,
    loading: null,
    more: null,
    busy: false,
  },

  onInit(param) {
    try {
      const p = typeof param === "string" && param ? JSON.parse(param) : param || {};
      this.state.id = p.id || "";
      this.state.title = p.title || "Biblioteca";
    } catch (e) {
      logger.log("bad param " + param);
    }
  },

  build() {
    this.state.destroyed = false; // in case the page object is reused
    try {
      this.buildPage();
    } catch (e) {
      showCrash("browse", e);
    }
  },

  onDestroy() {
    this.state.destroyed = true;
  },

  buildPage() {
    hmUI.createWidget(hmUI.widget.TEXT, {
      x: 8, y: 28, w: W - 16, h: 36,
      color: ACCENT, text_size: 22,
      align_h: hmUI.align.CENTER_H, align_v: hmUI.align.CENTER_V,
      text_style: hmUI.text_style.ELLIPSIS,
      text: this.state.title,
    });
    this.state.loading = hmUI.createWidget(hmUI.widget.TEXT, {
      x: 8, y: TOP, w: W - 16, h: 40,
      color: 0x888888, text_size: 18,
      align_h: hmUI.align.CENTER_H, align_v: hmUI.align.CENTER_V,
      text: "Carregando...",
    });
    this.loadPage();
  },

  /** Like messageBuilder.request, but replies after leaving the page are dropped. */
  request(method, params) {
    return new Promise((resolve, reject) => {
      messageBuilder.request({ method, params }).then(
        (data) => {
          if (this.state.destroyed) return;
          if (data.error) return reject(new Error(data.error));
          if (data.result && data.result.error) return reject(new Error(data.result.error));
          resolve(data.result);
        },
        (e) => {
          if (!this.state.destroyed) reject(e);
        }
      );
    });
  },

  loadPage() {
    if (this.state.busy) return;
    this.state.busy = true;
    this.request("BROWSE", { id: this.state.id, offset: this.state.offset, limit: PAGE })
      .then((res) => {
        this.state.busy = false;
        this.state.total = res.total;
        if (this.state.loading) {
          hmUI.deleteWidget(this.state.loading);
          this.state.loading = null;
        }
        if (this.state.more) {
          hmUI.deleteWidget(this.state.more);
          this.state.more = null;
        }
        if (res.total === 0) {
          this.note("Vazio");
          return;
        }
        res.items.forEach((item) => this.addRow(item));
        this.state.offset += res.items.length;
        if (this.state.offset < this.state.total) this.addMoreButton();
      })
      .catch((e) => {
        this.state.busy = false;
        logger.log("browse failed: " + e);
        if (this.state.loading) {
          this.state.loading.setProperty(hmUI.prop.TEXT, "Erro: " + String(e).slice(0, 40));
        }
      });
  },

  addRow(item) {
    const y = this.state.y;
    const onClick = () => this.open(item);

    // Background button first, texts on top; texts forward taps to the same handler.
    hmUI.createWidget(hmUI.widget.BUTTON, {
      x: 6, y, w: W - 12, h: ROW_H, radius: 12,
      text: "",
      normal_color: BG, press_color: BG_PRESSED,
      click_func: onClick,
    });
    const hasSub = !!item.subtitle;
    const title = hmUI.createWidget(hmUI.widget.TEXT, {
      x: 16, y: y + (hasSub ? 6 : 0), w: W - 32 - (item.browsable ? 12 : 0), h: hasSub ? 30 : ROW_H,
      color: 0xffffff, text_size: 19,
      align_h: hmUI.align.LEFT, align_v: hmUI.align.CENTER_V,
      text_style: hmUI.text_style.ELLIPSIS,
      text: item.title,
    });
    title.addEventListener(hmUI.event.CLICK_UP, onClick);
    if (hasSub) {
      const sub = hmUI.createWidget(hmUI.widget.TEXT, {
        x: 16, y: y + 34, w: W - 32, h: 22,
        color: 0x999999, text_size: 15,
        align_h: hmUI.align.LEFT, align_v: hmUI.align.CENTER_V,
        text_style: hmUI.text_style.ELLIPSIS,
        text: item.subtitle,
      });
      sub.addEventListener(hmUI.event.CLICK_UP, onClick);
    }
    if (item.browsable) {
      hmUI.createWidget(hmUI.widget.TEXT, {
        x: W - 28, y, w: 16, h: ROW_H,
        color: 0x666666, text_size: 20,
        align_h: hmUI.align.CENTER_H, align_v: hmUI.align.CENTER_V,
        text: ">",
      });
    }
    this.state.y += ROW_H + ROW_GAP;
  },

  addMoreButton() {
    const left = this.state.total - this.state.offset;
    this.state.more = hmUI.createWidget(hmUI.widget.BUTTON, {
      x: 17, y: this.state.y + 4, w: W - 34, h: 48, radius: 24,
      text: "Mais (" + left + ")", text_size: 20,
      normal_color: ACCENT, press_color: ACCENT_PRESSED,
      click_func: () => this.loadPage(),
    });
    // The "more" button sits below the last row; new rows will start where it is.
  },

  note(text) {
    hmUI.createWidget(hmUI.widget.TEXT, {
      x: 8, y: this.state.y, w: W - 16, h: 40,
      color: 0x888888, text_size: 18,
      align_h: hmUI.align.CENTER_H, align_v: hmUI.align.CENTER_V,
      text,
    });
  },

  open(item) {
    if (item.browsable) {
      go("pages/browse", { id: item.id, title: item.title });
      return;
    }
    if (item.playable) {
      this.request("CONTROL", { action: "playId", id: item.id })
        .then(() => go("pages/index"))
        .catch((e) => hmUI.showToast({ text: "Erro: " + String(e).slice(0, 30) }));
    }
  },
});
