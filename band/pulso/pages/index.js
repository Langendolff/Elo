import { DEVICE_WIDTH } from "../utils/config/device";
import { showCrash } from "../utils/crash";
import { createFitText } from "../utils/text";
import { coverName, hasCover, imgPath, saveCover, touch } from "../utils/covers";
import { go } from "../utils/nav";
import { loadCache, saveCache } from "../utils/cache";
import { setOnce } from "../utils/rows";

const logger = DeviceRuntimeCore.HmLogger.getLogger("band_remote");
const { messageBuilder } = getApp()._options.globalData;

const W = DEVICE_WIDTH; // 194 on Band 7
const ACCENT = 0xfc6950;

// Layout, top to bottom (screen is 194 x 368).
const COVER = 112; // multiple of 16; tap it to open the lyrics
const COVER_X = Math.floor((W - COVER) / 2);
const COVER_Y = 34; // clear of the Band 7's rounded top edge
const TITLE_Y = 148;
const ARTIST_Y = 192;
const BAR_X = 12;
const BAR_W = W - 24;
const BAR_Y = 218;
const BAR_H = 6;
// Transport: big play/pause in the middle, prev/next beside it. Icons are
// PNGs from tools/make_buttons.py (sizes must match the files).
const PLAY = 56;
const SKIP = 48;
const CTRL_Y = 246;
const PLAY_X = Math.floor((W - PLAY) / 2);
const SKIP_GAP = 10;
const VOL = 36;
const VOL_Y = 310;
const VOL_BAR_X = 12 + VOL + 12;
const VOL_BAR_W = W - 2 * VOL_BAR_X;
const HINT_Y = 348;
const KNOB = 14; // scrub handle, shown while dragging the progress bar
const COVER_RETRIES = 2; // failed downloads of one cover before giving up on it

// How often to ask the phone for fresh status (seconds). Between polls the
// position is extrapolated locally, so the bar moves without Bluetooth traffic.
const POLL_PLAYING = 10;
const POLL_PAUSED = 15;

function now() {
  return Date.now();
}

function fmt(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return m + ":" + (r < 10 ? "0" : "") + r;
}

function openLibrary() {
  go("pages/browse");
}

function openLyrics() {
  go("pages/lyrics");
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
    coverFails: {}, // cover key -> failed downloads
    canSeek: true,
    scrubbing: false,
    scrubPos: 0,
    volume: 0,
    maxVolume: 0,
    volumeHoldUntil: 0, // ignore polled volume briefly after a local change
    destroyed: false, // set on leave: late replies must not touch dead widgets
    timers: [],
    shown: {}, // last value set on each often-updated widget property
    savedKey: "",
  },

  build() {
    this.state.destroyed = false; // in case the page object is reused
    try {
      this.buildPage();
    } catch (e) {
      showCrash("index", e);
    }
  },

  buildPage() {
    const w = this.state.w;

    // ---- cover (tap -> lyrics)
    w.coverBg = hmUI.createWidget(hmUI.widget.FILL_RECT, {
      x: COVER_X, y: COVER_Y, w: COVER, h: COVER, radius: 10, color: 0x1c1c1e,
    });
    w.coverBg.addEventListener(hmUI.event.CLICK_UP, openLyrics);
    this.buildCoverPlaceholder();
    w.cover = null;

    w.info = hmUI.createWidget(hmUI.widget.TEXT, {
      x: 4, y: 14, w: W - 8, h: 18,
      color: 0x777777, text_size: 12,
      align_h: hmUI.align.CENTER_H, align_v: hmUI.align.CENTER_V,
      text: "",
    });

    // ---- title / artist
    w.title = createFitText({
      x: 6, y: TITLE_Y, w: W - 12, h: 44,
      color: 0xffffff,
      align_h: hmUI.align.CENTER_H, align_v: hmUI.align.CENTER_V,
      text: "Conectando...",
    }, [19, 17, 15, 13, 12]);
    w.artist = createFitText({
      x: 6, y: ARTIST_Y, w: W - 12, h: 20,
      color: 0xaaaaaa,
      align_h: hmUI.align.CENTER_H, align_v: hmUI.align.CENTER_V,
    }, [16, 14, 12]);

    // ---- progress: tap, or drag and release, to seek
    const seekArea = hmUI.createWidget(hmUI.widget.FILL_RECT, {
      x: 0, y: BAR_Y - 12, w: W, h: BAR_H + 32, color: 0x000000,
    });
    w.barBg = hmUI.createWidget(hmUI.widget.FILL_RECT, {
      x: BAR_X, y: BAR_Y, w: BAR_W, h: BAR_H, radius: 3, color: 0x3a3a3c,
    });
    w.barFg = hmUI.createWidget(hmUI.widget.FILL_RECT, {
      x: BAR_X, y: BAR_Y, w: 0, h: BAR_H, radius: 3, color: ACCENT,
    });
    w.knob = hmUI.createWidget(hmUI.widget.FILL_RECT, {
      x: BAR_X - KNOB / 2, y: BAR_Y + BAR_H / 2 - KNOB / 2, w: KNOB, h: KNOB,
      radius: KNOB / 2, color: 0xffffff,
    });
    w.knob.setProperty(hmUI.prop.VISIBLE, false);
    const timeText = (x, align) =>
      hmUI.createWidget(hmUI.widget.TEXT, {
        x, y: BAR_Y + 7, w: 70, h: 18,
        color: 0x888888, text_size: 13,
        align_h: align, align_v: hmUI.align.CENTER_V,
        text: "",
      });
    w.elapsed = timeText(BAR_X, hmUI.align.LEFT);
    w.total = timeText(W - BAR_X - 70, hmUI.align.RIGHT);
    [seekArea, w.barBg, w.barFg, w.knob, w.elapsed, w.total].forEach((r) => {
      r.addEventListener(hmUI.event.CLICK_DOWN, (info) => this.scrubStart(info));
      if (hmUI.event.MOVE !== undefined) {
        r.addEventListener(hmUI.event.MOVE, (info) => this.scrubMove(info));
      }
      r.addEventListener(hmUI.event.CLICK_UP, (info) => this.scrubEnd(info));
    });

    // ---- transport
    const iconBtn = (x, y, size, icon, onClick) =>
      hmUI.createWidget(hmUI.widget.BUTTON, {
        x, y, w: size, h: size, text: "",
        normal_src: "btn/" + icon + ".png", press_src: "btn/" + icon + "_p.png",
        click_func: onClick,
      });
    const skipY = CTRL_Y + (PLAY - SKIP) / 2;
    iconBtn(PLAY_X - SKIP_GAP - SKIP, skipY, SKIP, "prev", () => this.control("prev"));
    iconBtn(PLAY_X + PLAY + SKIP_GAP, skipY, SKIP, "next", () => this.control("next"));
    // Two buttons, one shown at a time: swapping images on one BUTTON isn't
    // reliable on API 1.0.
    const toggle = () => this.control("toggle");
    w.play = iconBtn(PLAY_X, CTRL_Y, PLAY, "play", toggle);
    w.pause = iconBtn(PLAY_X, CTRL_Y, PLAY, "pause", toggle);
    w.pause.setProperty(hmUI.prop.VISIBLE, false);

    // ---- volume: (quieter) ▬▬▬ (louder)
    iconBtn(12, VOL_Y, VOL, "vol_down", () => this.changeVolume("volDown"));
    iconBtn(W - 12 - VOL, VOL_Y, VOL, "vol_up", () => this.changeVolume("volUp"));
    hmUI.createWidget(hmUI.widget.FILL_RECT, {
      x: VOL_BAR_X, y: VOL_Y + VOL / 2 - 3, w: VOL_BAR_W, h: 6, radius: 3, color: 0x3a3a3c,
    });
    w.volFg = hmUI.createWidget(hmUI.widget.FILL_RECT, {
      x: VOL_BAR_X, y: VOL_Y + VOL / 2 - 3, w: 0, h: 6, radius: 3, color: 0xdddddd,
    });

    // ---- swipe up (or tap the hint) -> library
    const hintArea = hmUI.createWidget(hmUI.widget.FILL_RECT, {
      x: 40, y: HINT_Y - 4, w: W - 80, h: 20, color: 0x000000,
    });
    const chevron = hmUI.createWidget(hmUI.widget.IMG, {
      x: 58, y: HINT_Y, src: "btn/chevron_up.png",
    });
    const hint = hmUI.createWidget(hmUI.widget.TEXT, {
      x: 76, y: HINT_Y - 2, w: 80, h: 18,
      color: 0x8e8e93, text_size: 13,
      align_h: hmUI.align.LEFT, align_v: hmUI.align.CENTER_V,
      text: "Biblioteca",
    });
    [hintArea, chevron, hint].forEach((r) => r.addEventListener(hmUI.event.CLICK_UP, openLibrary));
    if (typeof hmApp.registerGestureEvent === "function") {
      hmApp.registerGestureEvent((event) => {
        if (event === hmApp.gesture.UP) {
          openLibrary();
          return true; // handled: don't let the system act on it
        }
        return false;
      });
    }

    this.showSaved();
    this.refresh();
    this.state.tick = timer.createTimer(1000, 1000, () => this.onTick());
  },

  onDestroy() {
    this.state.destroyed = true;
    if (this.state.tick) timer.stopTimer(this.state.tick);
    this.state.timers.forEach((t) => timer.stopTimer(t));
    this.state.timers = [];
    if (typeof hmApp.unregisterGestureEvent === "function") hmApp.unregisterGestureEvent();
  },

  // ------------------------------------------------------------ data

  /** Resolves only while this page is alive; replies arriving after the user
   *  left are dropped (never resolved nor rejected). */
  request(method, params) {
    return new Promise((resolve, reject) => {
      messageBuilder.request({ method, params }).then(
        (data) => {
          if (this.state.destroyed) return;
          if (data.error) reject(new Error(data.error));
          else resolve(data.result);
        },
        (e) => {
          if (!this.state.destroyed) reject(e);
        }
      );
    });
  },

  /** The track, cover and volume from the last opening, until the phone answers. */
  showSaved() {
    const s = loadCache("track");
    if (!s) return;
    this.state.savedKey = s.mediaKey + "#" + s.coverKey;
    this.state.mediaKey = s.mediaKey;
    this.setTrack(s.title, s.artist);
    this.info(s.playerName);
    this.setVolume(s.volume, s.maxVolume);
    this.state.coverKey = s.coverKey;
    this.loadCover(s.coverKey, true);
  },

  /** Saved when the track changes, not on every poll: it's a flash write. */
  saveTrack(s) {
    const st = this.state;
    const key = st.mediaKey + "#" + st.coverKey;
    if (key === st.savedKey) return;
    st.savedKey = key;
    saveCache("track", {
      mediaKey: st.mediaKey, coverKey: st.coverKey,
      title: s.title || "(sem título)", artist: s.artist || "",
      playerName: s.playerName || "", volume: s.volume, maxVolume: s.maxVolume,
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
          this.setTrack("Abra um player de música", "");
          this.setPlaying(false);
          this.info("");
          return;
        }
        this.state.position = s.position || 0;
        this.state.duration = s.duration || 0;
        this.state.canSeek = s.canSeek !== false && this.state.duration > 0;
        this.state.stamp = now();
        this.setPlaying(s.state === "playing" || s.state === "buffering");
        const key = (s.title || "") + "|" + (s.artist || "");
        if (key !== this.state.mediaKey) {
          this.state.mediaKey = key;
          this.setTrack(s.title || "(sem título)", s.artist || "");
        }
        const coverKey = s.hasArt ? (s.album || s.title || "") + "|" + (s.artist || "") : "";
        if (coverKey !== this.state.coverKey) {
          this.state.coverKey = coverKey;
          this.loadCover(coverKey);
        }
        if (now() > this.state.volumeHoldUntil) this.setVolume(s.volume, s.maxVolume);
        this.state.canBrowse = s.canBrowse !== false;
        this.info(s.playerName || ""); // which app is being controlled
        this.drawProgress();
        this.saveTrack(s);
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
    if (this.state.destroyed) return;
    const t = timer.createTimer(delay || 400, 100000, () => {
      timer.stopTimer(t);
      this.state.timers = this.state.timers.filter((x) => x !== t);
      if (!this.state.destroyed) this.refresh();
    });
    this.state.timers.push(t);
  },

  onTick() {
    const st = this.state;
    st.sinceUpdate += 1;
    // A release that never arrived (finger slid off the screen): drop the drag.
    if (st.scrubbing && now() - st.scrubSince > 8000) st.scrubbing = false;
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

  changeVolume(action) {
    const st = this.state;
    if (st.maxVolume > 0) {
      // The phone reports the new level a moment late: update locally and
      // ignore polled values for a couple of seconds.
      const v = st.volume + (action === "volUp" ? 1 : -1);
      this.setVolume(Math.max(0, Math.min(st.maxVolume, v)), st.maxVolume);
      st.volumeHoldUntil = now() + 2500;
    }
    this.request("CONTROL", { action }).catch((e) => this.info("Erro: " + String(e).slice(0, 30)));
  },

  /** Position under a touch on the progress bar, in ms. */
  posAt(info) {
    const frac = Math.min(1, Math.max(0, (info.x - BAR_X) / BAR_W));
    return Math.floor(frac * this.state.duration);
  },

  scrubStart(info) {
    const st = this.state;
    if (!info) return;
    if (!st.duration) return;
    if (!st.canSeek) {
      this.info("Este player não deixa mudar o tempo");
      return;
    }
    st.scrubbing = true;
    st.scrubSince = now();
    st.scrubPos = this.posAt(info);
    this.drawProgress();
  },

  scrubMove(info) {
    const st = this.state;
    if (!st.scrubbing || !info) return;
    st.scrubPos = this.posAt(info);
    this.drawProgress();
  },

  scrubEnd(info) {
    const st = this.state;
    if (!st.scrubbing) return;
    st.scrubbing = false;
    const ms = info ? this.posAt(info) : st.scrubPos;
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
    const pos = st.scrubbing ? st.scrubPos : this.currentPosition();
    const frac = st.duration > 0 ? pos / st.duration : 0;
    const fill = Math.round(BAR_W * frac);
    // This runs every second: only what changed is set.
    const shown = st.shown;
    setOnce(shown, "fill", st.w.barFg, hmUI.prop.MORE, {
      x: BAR_X, y: BAR_Y, w: fill, h: BAR_H, radius: 3, color: ACCENT,
    });
    if (st.scrubbing !== st.knobShown) {
      st.knobShown = st.scrubbing;
      st.w.knob.setProperty(hmUI.prop.VISIBLE, st.scrubbing);
    }
    if (st.scrubbing) {
      st.w.knob.setProperty(hmUI.prop.MORE, {
        x: BAR_X + fill - KNOB / 2, y: BAR_Y + BAR_H / 2 - KNOB / 2, w: KNOB, h: KNOB,
        radius: KNOB / 2, color: 0xffffff,
      });
    }
    setOnce(shown, "elapsedColor", st.w.elapsed, hmUI.prop.COLOR, st.scrubbing ? 0xffffff : 0x888888);
    setOnce(shown, "elapsed", st.w.elapsed, hmUI.prop.TEXT, st.duration ? fmt(pos) : "");
    setOnce(shown, "total", st.w.total, hmUI.prop.TEXT, st.duration ? fmt(st.duration) : "");
  },

  setVolume(volume, maxVolume) {
    const st = this.state;
    st.volume = volume || 0;
    st.maxVolume = maxVolume || 0;
    const frac = st.maxVolume > 0 ? st.volume / st.maxVolume : 0;
    setOnce(st.shown, "volume", st.w.volFg, hmUI.prop.MORE, {
      x: VOL_BAR_X, y: VOL_Y + VOL / 2 - 3, w: Math.round(VOL_BAR_W * frac), h: 6, radius: 3, color: 0xdddddd,
    });
  },

  setPlaying(playing) {
    if (playing === this.state.playing && this.state.toggleDrawn) return;
    this.state.playing = playing;
    this.state.toggleDrawn = true;
    this.state.w.play.setProperty(hmUI.prop.VISIBLE, !playing);
    this.state.w.pause.setProperty(hmUI.prop.VISIBLE, playing);
  },

  /** `cachedOnly`: show it if it's on the band, never download (the saved track at opening). */
  loadCover(key, cachedOnly) {
    if (!key) {
      this.showCover(null);
      return;
    }
    // Size is part of the name so covers cached at another size aren't reused.
    const name = coverName(key + "@" + COVER);
    if (hasCover(name)) {
      touch(name);
      this.showCover(imgPath(name));
      return;
    }
    this.showCover(null); // placeholder while it downloads
    if (cachedOnly) {
      this.state.coverKey = ""; // let the first status download it
      return;
    }
    const fails = this.state.coverFails;
    if ((fails[key] || 0) > COVER_RETRIES) return; // keep the placeholder
    this.request("ART", { size: COVER })
      .then((res) => {
        if (key !== this.state.coverKey) return; // track changed meanwhile
        // A real cover is several KB; anything tiny is an error, not an image.
        if (!res || typeof res.data !== "string" || res.data.length < 64) {
          throw new Error("bad cover data");
        }
        saveCover(name, res.data);
        this.showCover(imgPath(name));
      })
      .catch((e) => {
        logger.log("cover failed: " + e);
        fails[key] = (fails[key] || 0) + 1;
        // Forget the key so the next status poll tries again, a few times.
        if (key === this.state.coverKey && fails[key] <= COVER_RETRIES) this.state.coverKey = "";
      });
  },

  /** Music note drawn under the cover: shows when there is no artwork, while
   *  it downloads, or if the image fails to draw. */
  buildCoverPlaceholder() {
    const cx = COVER_X + COVER / 2;
    const cy = COVER_Y + COVER / 2;
    const color = 0x48484a;
    const R = 10; // note head radius
    const STEM = 4;
    const left = cx - 22;
    const right = cx + 14;
    const headY = cy + 12;
    const topY = cy - 26;
    const parts = [
      { x: left - R, y: headY - R, w: 2 * R, h: 2 * R, radius: R }, // heads
      { x: right - R, y: headY - R, w: 2 * R, h: 2 * R, radius: R },
      { x: left + R - STEM, y: topY, w: STEM, h: headY - topY }, // stems
      { x: right + R - STEM, y: topY, w: STEM, h: headY - topY },
      { x: left + R - STEM, y: topY, w: right - left + STEM, h: 9, radius: 2 }, // beam
    ];
    parts.forEach((p) => {
      const r = hmUI.createWidget(hmUI.widget.FILL_RECT, Object.assign({ color }, p));
      r.addEventListener(hmUI.event.CLICK_UP, openLyrics);
    });
  },

  showCover(src) {
    const w = this.state.w;
    if (w.cover) {
      hmUI.deleteWidget(w.cover);
      w.cover = null;
    }
    if (src) {
      w.cover = hmUI.createWidget(hmUI.widget.IMG, { x: COVER_X, y: COVER_Y, src });
      w.cover.addEventListener(hmUI.event.CLICK_UP, openLyrics);
    }
  },

  setTrack(title, artist) {
    this.state.w.title.set(title);
    this.state.w.artist.set(artist || "");
  },

  info(text) {
    setOnce(this.state.shown, "info", this.state.w.info, hmUI.prop.TEXT, text || "");
  },
});
