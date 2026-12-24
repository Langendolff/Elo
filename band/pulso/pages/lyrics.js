import { DEVICE_WIDTH } from "../utils/config/device";
import { showCrash } from "../utils/crash";
import { createFitText, measureHeight } from "../utils/text";
import { loadCache, saveCache } from "../utils/cache";

const logger = DeviceRuntimeCore.HmLogger.getLogger("band_remote_lyrics");
const { messageBuilder } = getApp()._options.globalData;

const W = DEVICE_WIDTH; // 194 on Band 7
const ACCENT = 0xfc6950;
const POLL = 10; // seconds between status checks while on this page

const SOURCE_LABEL = { file: "do arquivo", lrc: "arquivo .lrc", lrclib: "LRCLIB" };

// Karaoke layout: 2 lines before, the current line, 2 lines after.
// Each slot shrinks its font (sizes, largest first) until the line fits whole.
const SLOTS = [
  { y: 32, h: 44, sizes: [15, 13, 12], color: 0x555555 },
  { y: 80, h: 54, sizes: [17, 15, 13, 12], color: 0x888888 },
  { y: 138, h: 118, sizes: [23, 21, 19, 17, 15, 13], color: 0xffffff },
  { y: 260, h: 54, sizes: [17, 15, 13, 12], color: 0x888888 },
  { y: 318, h: 44, sizes: [15, 13, 12], color: 0x555555 },
];

function now() {
  return Date.now();
}

Page({
  state: {
    destroyed: false,
    lines: [], // [[ms, text], ...]
    synced: false,
    slots: [],
    shown: -2, // index of the line currently in the middle slot
    position: 0,
    stamp: 0,
    playing: false,
    duration: 0,
    mediaKey: "",
    tick: null,
    sinceUpdate: 0,
    message: null,
    widgets: [], // everything drawn for the current track's lyrics
  },

  build() {
    this.state.destroyed = false; // in case the page object is reused
    try {
      this.buildPage();
    } catch (e) {
      showCrash("lyrics", e);
    }
  },

  buildPage() {
    this.state.message = hmUI.createWidget(hmUI.widget.TEXT, {
      x: 8, y: 140, w: W - 16, h: 80,
      color: 0x888888, text_size: 18,
      align_h: hmUI.align.CENTER_H, align_v: hmUI.align.CENTER_V,
      text_style: hmUI.text_style.WRAP,
      text: "Buscando letra...",
    });
    // Lyrics of the last track whose lyrics were opened: shown at once if it's still playing.
    const track = loadCache("track");
    const saved = loadCache("lyrics");
    if (track && saved && saved.key === track.mediaKey) {
      this.state.mediaKey = saved.key;
      this.showLyrics(saved.res);
      this.loadStatus(false);
    } else {
      this.loadStatus(true);
    }
    this.state.tick = timer.createTimer(500, 500, () => this.onTick());
  },

  onDestroy() {
    this.state.destroyed = true;
    if (this.state.tick) timer.stopTimer(this.state.tick);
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

  // ------------------------------------------------------------ data

  loadStatus(first) {
    this.request("STATUS")
      .then((s) => {
        this.state.sinceUpdate = 0;
        this.state.position = s.position || 0;
        this.state.duration = s.duration || 0;
        this.state.stamp = now();
        this.state.playing = s.state === "playing" || s.state === "buffering";
        const key = (s.title || "") + "|" + (s.artist || "");
        if (first || key !== this.state.mediaKey) {
          this.state.mediaKey = key;
          this.loadLyrics();
        }
      })
      .catch((e) => this.showMessage("Ponte indisponível\n" + String(e).slice(0, 40)));
  },

  loadLyrics() {
    this.clearLyrics();
    this.showMessage("Buscando letra...");
    const key = this.state.mediaKey;
    this.request("LYRICS")
      .then((res) => {
        if (key !== this.state.mediaKey) return; // the track changed meanwhile
        if (res.source !== "error") saveCache("lyrics", { key, res });
        this.showLyrics(res);
      })
      .catch((e) => this.showMessage("Erro: " + String(e).slice(0, 40)));
  },

  showLyrics(res) {
    const lines = (res.lines || []).filter((l) => l[1] !== undefined);
    if (!lines.length || res.source === "none" || res.source === "error") {
      this.showMessage(res.source === "error" ? "Sem conexão para buscar a letra" : "Letra não encontrada");
      return;
    }
    this.state.lines = lines;
    this.state.synced = !!res.synced;
    this.hideMessage();
    if (this.state.synced) this.buildKaraoke();
    else this.buildPlain(res);
  },

  onTick() {
    this.state.sinceUpdate += 0.5;
    if (this.state.synced) this.drawKaraoke();
    const st = this.state;
    const ended = st.playing && st.duration > 0 && this.currentPosition() >= st.duration;
    if (st.sinceUpdate >= POLL || ended) {
      st.sinceUpdate = 0;
      this.loadStatus(false);
    }
  },

  currentPosition() {
    const st = this.state;
    return st.playing ? st.position + (now() - st.stamp) : st.position;
  },

  // ------------------------------------------------------------ synced view

  /** Creates a widget that belongs to the current track's lyrics. */
  add(type, opts) {
    const w = hmUI.createWidget(type, opts);
    this.state.widgets.push(w);
    return w;
  },

  clearLyrics() {
    this.state.widgets.forEach((w) => hmUI.deleteWidget(w));
    this.state.widgets = [];
    this.state.slots = [];
    this.state.lines = [];
    this.state.synced = false;
  },

  buildKaraoke() {
    this.state.slots = SLOTS.map((s) =>
      createFitText({
        x: 6, y: s.y, w: W - 12, h: s.h,
        color: s.color,
        align_h: hmUI.align.CENTER_H, align_v: hmUI.align.CENTER_V,
      }, s.sizes, (type, o) => this.add(type, o))
    );
    this.state.shown = -2;
    this.drawKaraoke();
  },

  drawKaraoke() {
    const st = this.state;
    if (!st.slots.length) return;
    const pos = this.currentPosition() + 300; // show a line slightly before it is sung
    // Last line whose time has passed (-1 = before the first line).
    let idx = -1;
    for (let i = 0; i < st.lines.length; i++) {
      if (st.lines[i][0] <= pos) idx = i;
      else break;
    }
    if (idx === st.shown) return;
    st.shown = idx;
    for (let s = 0; s < SLOTS.length; s++) {
      const li = idx + s - 2;
      let text = li >= 0 && li < st.lines.length ? st.lines[li][1] : "";
      if (s === 2 && !text) text = "...";
      st.slots[s].set(text);
    }
  },

  // ------------------------------------------------------------ plain view

  buildPlain(res) {
    // Unsynced lyrics: one long scrolling page.
    let y = 20;
    this.add(hmUI.widget.TEXT, {
      x: 8, y, w: W - 16, h: 28,
      color: ACCENT, text_size: 18,
      align_h: hmUI.align.CENTER_H, align_v: hmUI.align.CENTER_V,
      text_style: hmUI.text_style.ELLIPSIS,
      text: res.title || "",
    });
    y += 36;
    const text = this.state.lines.map((l) => l[1]).join("\n");
    const h = measureHeight(text, 17, W - 20) + 24;
    this.add(hmUI.widget.TEXT, {
      x: 10, y, w: W - 20, h,
      color: 0xdddddd, text_size: 17,
      align_h: hmUI.align.CENTER_H, align_v: hmUI.align.TOP,
      text_style: hmUI.text_style.WRAP,
      text,
    });
    y += h;
    this.add(hmUI.widget.TEXT, {
      x: 8, y, w: W - 16, h: 30,
      color: 0x555555, text_size: 13,
      align_h: hmUI.align.CENTER_H, align_v: hmUI.align.CENTER_V,
      text: "Letra " + (SOURCE_LABEL[res.source] || res.source),
    });
  },

  // ------------------------------------------------------------ messages

  showMessage(text) {
    if (!this.state.message) {
      this.state.message = hmUI.createWidget(hmUI.widget.TEXT, {
        x: 8, y: 140, w: W - 16, h: 80,
        color: 0x888888, text_size: 18,
        align_h: hmUI.align.CENTER_H, align_v: hmUI.align.CENTER_V,
        text_style: hmUI.text_style.WRAP,
        text,
      });
    } else {
      this.state.message.setProperty(hmUI.prop.TEXT, text);
    }
  },

  hideMessage() {
    if (this.state.message) {
      hmUI.deleteWidget(this.state.message);
      this.state.message = null;
    }
  },
});
