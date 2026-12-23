import { DEVICE_WIDTH } from "../utils/config/device";

const logger = DeviceRuntimeCore.HmLogger.getLogger("band_remote");
const { messageBuilder } = getApp()._options.globalData;

const W = DEVICE_WIDTH; // 194 on Band 7
const ACCENT = 0xfc6950;
const ACCENT_PRESSED = 0xfeb4a8;
const BTN = 0x2c2c2e;
const BTN_PRESSED = 0x48484a;

// Progress bar geometry.
const BAR_X = 12;
const BAR_W = W - 24;
const BAR_Y = 170;
const BAR_H = 6;

// How often to ask the phone for fresh status (seconds). Between polls the
// position is extrapolated locally, so the bar moves without Bluetooth traffic.
const POLL_PLAYING = 10;
const POLL_PAUSED = 15;

// Album cover: 80x80 device-format image fetched from the bridge.
const COVER = 80;
const COVER_X = Math.floor((W - COVER) / 2);
const COVER_Y = 8;

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
function base64ToBytes(str) {
  const lookup = {};
  for (let i = 0; i < B64.length; i++) lookup[B64[i]] = i;
  const clean = str.replace(/=+$/, "");
  const out = new Uint8Array(Math.floor((clean.length * 3) / 4));
  let o = 0;
  for (let i = 0; i < clean.length; i += 4) {
    const a = lookup[clean[i]], b = lookup[clean[i + 1]];
    const c = lookup[clean[i + 2]], d = lookup[clean[i + 3]];
    out[o++] = (a << 2) | (b >> 4);
    if (c !== undefined) out[o++] = ((b & 15) << 4) | (c >> 2);
    if (d !== undefined) out[o++] = ((c & 3) << 6) | d;
  }
  return out;
}

// Files written with hmFS.open land in the app's data dir; IMG resolves paths
// from the assets dir, so we reach the data dir through ../../data/<APPID>/.
const APP_HEX = ("00000000" + hmApp.packageInfo().appId.toString(16).toUpperCase()).slice(-8);
function dataPathForImg(name) {
  return "../../data/" + APP_HEX + "/" + name;
}

function now() {
  return Date.now();
}

function fmt(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return m + ":" + (r < 10 ? "0" : "") + r;
}

Page({
  state: {
    w: {}, // widgets
    tick: null,
    sinceUpdate: 0,
    playing: false,
    position: 0, // ms, at `stamp`
    duration: 0,
    stamp: 0,
    mediaKey: "",
    busy: false,
    coverKey: "",
    coverSeq: 0,
  },

  build() {
    const w = this.state.w;

    w.coverBg = hmUI.createWidget(hmUI.widget.FILL_RECT, {
      x: COVER_X, y: COVER_Y, w: COVER, h: COVER, radius: 8, color: 0x1c1c1e,
    });
    w.cover = null;

    w.title = hmUI.createWidget(hmUI.widget.TEXT, {
      x: 8, y: 92, w: W - 16, h: 46,
      color: 0xffffff, text_size: 19,
      align_h: hmUI.align.CENTER_H, align_v: hmUI.align.CENTER_V,
      text_style: hmUI.text_style.WRAP,
      text: "Conectando...",
    });
    w.artist = hmUI.createWidget(hmUI.widget.TEXT, {
      x: 8, y: 138, w: W - 16, h: 22,
      color: 0xaaaaaa, text_size: 16,
      align_h: hmUI.align.CENTER_H, align_v: hmUI.align.CENTER_V,
      text_style: hmUI.text_style.ELLIPSIS,
      text: "",
    });

    // Tap anywhere on the bar row to seek.
    const seekArea = hmUI.createWidget(hmUI.widget.FILL_RECT, {
      x: 0, y: BAR_Y - 14, w: W, h: BAR_H + 28, color: 0x000000,
    });
    w.barBg = hmUI.createWidget(hmUI.widget.FILL_RECT, {
      x: BAR_X, y: BAR_Y, w: BAR_W, h: BAR_H, radius: 3, color: 0x3a3a3c,
    });
    w.barFg = hmUI.createWidget(hmUI.widget.FILL_RECT, {
      x: BAR_X, y: BAR_Y, w: 0, h: BAR_H, radius: 3, color: ACCENT,
    });
    [seekArea, w.barBg, w.barFg].forEach((r) =>
      r.addEventListener(hmUI.event.CLICK_UP, (info) => this.seekTo(info))
    );

    const timeText = (x, align) =>
      hmUI.createWidget(hmUI.widget.TEXT, {
        x, y: BAR_Y + 9, w: 70, h: 18,
        color: 0x888888, text_size: 14,
        align_h: align, align_v: hmUI.align.CENTER_V,
        text: "",
      });
    w.elapsed = timeText(BAR_X, hmUI.align.LEFT);
    w.total = timeText(W - BAR_X - 70, hmUI.align.RIGHT);

    // Transport row.
    const round = (x, text, action) =>
      hmUI.createWidget(hmUI.widget.BUTTON, {
        x, y: 204, w: 54, h: 50, radius: 25,
        text, text_size: 22,
        normal_color: BTN, press_color: BTN_PRESSED,
        click_func: () => this.control(action),
      });
    round(12, "<<", "prev");
    w.toggle = round(70, ">", "toggle");
    round(128, ">>", "next");

    const wide = (y, text, url) =>
      hmUI.createWidget(hmUI.widget.BUTTON, {
        x: 17, y, w: W - 34, h: 44, radius: 22,
        text, text_size: 21,
        normal_color: ACCENT, press_color: ACCENT_PRESSED,
        click_func: () => hmApp.gotoPage({ url, param: JSON.stringify({}) }),
      });
    wide(264, "Biblioteca", "pages/browse");
    wide(314, "Letra", "pages/lyrics");

    w.info = hmUI.createWidget(hmUI.widget.TEXT, {
      x: COVER_X + COVER + 4, y: COVER_Y, w: W - COVER_X - COVER - 6, h: COVER,
      color: 0x666666, text_size: 12,
      text_style: hmUI.text_style.WRAP,
      align_h: hmUI.align.CENTER_H, align_v: hmUI.align.CENTER_V,
      text: "",
    });

    this.refresh();
    this.state.tick = timer.createTimer(1000, 1000, () => this.onTick());
  },

  onDestroy() {
    if (this.state.tick) timer.stopTimer(this.state.tick);
  },

  // ------------------------------------------------------------ data

  request(method, params) {
    return messageBuilder.request({ method, params }).then((data) => {
      if (data.error) throw new Error(data.error);
      return data.result;
    });
  },

  refresh() {
    if (this.state.busy) return;
    this.state.busy = true;
    this.request("STATUS")
      .then((s) => {
        this.state.busy = false;
        this.state.sinceUpdate = 0;
        if (s.error) {
          this.setTrack("Abra o Symfonium", "");
          this.setPlaying(false);
          this.info("");
          return;
        }
        this.state.position = s.position || 0;
        this.state.duration = s.duration || 0;
        this.state.stamp = now();
        this.setPlaying(s.state === "playing" || s.state === "buffering");
        const key = (s.title || "") + "|" + (s.artist || "");
        if (key !== this.state.mediaKey) {
          this.state.mediaKey = key;
          this.setTrack(s.title || "(sem título)", s.artist || "");
        }
        const coverKey = s.hasArt ? (s.album || "") + "|" + (s.artist || "") + "|" + key : "";
        if (coverKey !== this.state.coverKey) {
          this.state.coverKey = coverKey;
          this.loadCover(coverKey);
        }
        this.info("");
        this.drawProgress();
      })
      .catch((e) => {
        this.state.busy = false;
        this.state.sinceUpdate = 0;
        logger.log("status failed: " + e);
        this.state.mediaKey = "";
        this.setTrack("Ponte indisponível", "");
        this.info(String(e).slice(0, 40));
      });
  },

  /** Refresh shortly after a command so the player has time to apply it. */
  refreshSoon(delay) {
    const t = timer.createTimer(delay || 400, 100000, () => {
      timer.stopTimer(t);
      this.refresh();
    });
  },

  onTick() {
    const st = this.state;
    st.sinceUpdate += 1;
    this.drawProgress();
    const trackOver = st.playing && st.duration > 0 && this.currentPosition() >= st.duration;
    const due = st.sinceUpdate >= (st.playing ? POLL_PLAYING : POLL_PAUSED);
    if (trackOver || due) this.refresh();
  },

  currentPosition() {
    const st = this.state;
    const p = st.playing ? st.position + (now() - st.stamp) : st.position;
    return st.duration > 0 ? Math.min(p, st.duration) : p;
  },

  // ------------------------------------------------------------ actions

  control(action, extra) {
    // Optimistic UI for play/pause so the button reacts immediately.
    if (action === "toggle") {
      this.state.position = this.currentPosition();
      this.state.stamp = now();
      this.setPlaying(!this.state.playing);
    }
    const params = Object.assign({ action }, extra || {});
    this.request("CONTROL", params)
      .then(() => this.refreshSoon(action === "toggle" ? 600 : 400))
      .catch((e) => this.info("Erro: " + String(e).slice(0, 30)));
  },

  seekTo(info) {
    const st = this.state;
    if (!st.duration || !info) return;
    const frac = Math.min(1, Math.max(0, (info.x - BAR_X) / BAR_W));
    const ms = Math.floor(frac * st.duration);
    st.position = ms;
    st.stamp = now();
    this.drawProgress();
    this.request("CONTROL", { action: "seek", ms })
      .then(() => this.refreshSoon(500))
      .catch((e) => this.info("Erro: " + String(e).slice(0, 30)));
  },

  // ------------------------------------------------------------ drawing

  drawProgress() {
    const st = this.state;
    const pos = this.currentPosition();
    const frac = st.duration > 0 ? pos / st.duration : 0;
    st.w.barFg.setProperty(hmUI.prop.MORE, {
      x: BAR_X, y: BAR_Y, w: Math.round(BAR_W * frac), h: BAR_H, radius: 3, color: ACCENT,
    });
    st.w.elapsed.setProperty(hmUI.prop.TEXT, st.duration ? fmt(pos) : "");
    st.w.total.setProperty(hmUI.prop.TEXT, st.duration ? fmt(st.duration) : "");
  },

  setPlaying(playing) {
    if (playing === this.state.playing && this.state.toggleDrawn) return;
    this.state.playing = playing;
    this.state.toggleDrawn = true;
    this.state.w.toggle.setProperty(hmUI.prop.MORE, {
      x: 70, y: 204, w: 54, h: 50, radius: 25,
      text: playing ? "II" : ">", text_size: 22,
      normal_color: playing ? ACCENT : BTN,
      press_color: playing ? ACCENT_PRESSED : BTN_PRESSED,
      click_func: () => this.control("toggle"),
    });
  },

  loadCover(key) {
    if (!key) {
      this.showCover(null);
      return;
    }
    this.request("ART", { size: COVER })
      .then((res) => {
        if (key !== this.state.coverKey) return; // track changed meanwhile
        const bytes = base64ToBytes(res.data);
        // Alternate file names so the IMG widget never shows a cached old cover.
        const name = "cover" + (this.state.coverSeq++ % 2) + ".png";
        const fd = hmFS.open(name, hmFS.O_CREAT | hmFS.O_RDWR | hmFS.O_TRUNC);
        hmFS.write(fd, bytes.buffer, 0, bytes.length);
        hmFS.close(fd);
        this.showCover(dataPathForImg(name));
      })
      .catch((e) => {
        logger.log("cover failed: " + e);
        this.showCover(null);
      });
  },

  showCover(src) {
    const w = this.state.w;
    if (w.cover) {
      hmUI.deleteWidget(w.cover);
      w.cover = null;
    }
    if (src) w.cover = hmUI.createWidget(hmUI.widget.IMG, { x: COVER_X, y: COVER_Y, src });
  },

  setTrack(title, artist) {
    this.state.w.title.setProperty(hmUI.prop.TEXT, title);
    this.state.w.artist.setProperty(hmUI.prop.TEXT, artist || "");
  },

  info(text) {
    this.state.w.info.setProperty(hmUI.prop.TEXT, text || "");
  },
});
