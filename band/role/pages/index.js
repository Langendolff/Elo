import { DEVICE_WIDTH } from "../utils/config/device";
import { showCrash } from "../utils/crash";
import { pageRequest } from "../utils/format";
import { openMemo, poll } from "../utils/cache";

const { messageBuilder } = getApp()._options.globalData;

const W = DEVICE_WIDTH; // 194 on Band 7
const TOP = 30; // clear of the rounded top edge
const BG = 0x1c1c1e;
const BG_PRESSED = 0x3a3a3c;
const STATUS_S = 4;
const MIN_GAP_MS = 350; // ignore double taps/swipes

/**
 * Rolê: remote control for short videos playing on the phone. Swipe up for
 * the next video, down for the previous one, like the feed itself.
 */
const HINT = "Deslize ↑ próximo · ↓ anterior";
const DOUBLE_TAP_MS = 320;

function loadMode() {
  try {
    return hmFS.SysProGetChars("role_mode") === "gestures" ? "gestures" : "buttons";
  } catch (e) {
    return "buttons";
  }
}

function saveMode(mode) {
  try {
    hmFS.SysProSetChars("role_mode", mode);
  } catch (e) {
    // not persisted; fine
  }
}

Page({
  state: {
    destroyed: false, tick: null, app: null, info: null, last: 0, infoUntil: 0,
    mode: "buttons", widgets: [], tapTimer: null, creator: "",
    statusMemo: null, statusShown: null,
  },

  build() {
    this.state.destroyed = false;
    try {
      const st = this.state;
      st.app = hmUI.createWidget(hmUI.widget.TEXT, {
        x: 8, y: TOP, w: W - 16, h: 28, color: 0xffffff, text_size: 19,
        align_h: hmUI.align.CENTER_H, align_v: hmUI.align.CENTER_V,
        text_style: hmUI.text_style.ELLIPSIS, text: "Rolê",
      });
      st.info = hmUI.createWidget(hmUI.widget.TEXT, {
        x: 8, y: TOP + 28, w: W - 16, h: 24, color: 0x999999, text_size: 15,
        align_h: hmUI.align.CENTER_H, align_v: hmUI.align.CENTER_V,
        text_style: hmUI.text_style.ELLIPSIS, text: "Conectando...",
      });
      st.mode = loadMode();
      this.draw();

      if (typeof hmApp.registerGestureEvent === "function") {
        hmApp.registerGestureEvent((event) => {
          if (event === hmApp.gesture.UP) { this.send("next"); return true; }
          if (event === hmApp.gesture.DOWN) { this.send("prev"); return true; }
          return false;
        });
      }
      // Keep the band's screen on while it's used as a remote.
      if (typeof hmSetting !== "undefined" && hmSetting.setBrightScreen) hmSetting.setBrightScreen(300);

      this.status();
      st.tick = timer.createTimer(STATUS_S * 1000, STATUS_S * 1000, () => this.status());
    } catch (e) {
      showCrash("index", e);
    }
  },

  onDestroy() {
    const st = this.state;
    st.destroyed = true;
    if (st.tick) timer.stopTimer(st.tick);
    if (st.tapTimer) timer.stopTimer(st.tapTimer);
    if (typeof hmApp.unregisterGestureEvent === "function") hmApp.unregisterGestureEvent();
    if (typeof hmSetting !== "undefined" && hmSetting.setBrightScreenCancel) hmSetting.setBrightScreenCancel();
  },

  add(type, o) {
    const w = hmUI.createWidget(type, o);
    this.state.widgets.push(w);
    return w;
  },

  /** Builds the controls for the current mode, plus the switch at the bottom. */
  draw() {
    const st = this.state;
    st.widgets.forEach((w) => hmUI.deleteWidget(w));
    st.widgets = [];
    if (st.mode === "buttons") {
      // Images from tools/make_buttons.py: w/h must match the files.
      const button = (x, y, w, h, icon, action, params) =>
        this.add(hmUI.widget.BUTTON, {
          x, y, w, h, text: "",
          normal_src: "btn/" + icon + ".png", press_src: "btn/" + icon + "_p.png",
          click_func: () => this.send(action, params),
        });
      // Arrows point the way the feed moves: up = previous, down = next.
      button(10, TOP + 60, W - 20, 50, "prev", "prev");
      button(10, TOP + 118, W - 20, 70, "pause", "pause");
      button(10, TOP + 196, W - 20, 50, "next", "next");
      button(10, TOP + 254, 50, 44, "vol_down", "vol", { dir: "down" });
      button(66, TOP + 254, 62, 44, "like", "like");
      button(134, TOP + 254, 50, 44, "vol_up", "vol", { dir: "up" });
    } else {
      // The whole area is a touch pad: one tap pauses, two taps like.
      this.add(hmUI.widget.BUTTON, {
        x: 6, y: TOP + 58, w: W - 12, h: 240, radius: 18, text: "",
        normal_color: 0x141416, press_color: 0x2a2a2e,
        click_func: () => this.tap(),
      });
      const lines = [["1 toque", "pausar"], ["2 toques", "curtir"], ["↑ deslize", "próximo"], ["↓ deslize", "anterior"]];
      lines.forEach(([a, b], i) => {
        const t = this.add(hmUI.widget.TEXT, {
          x: 14, y: TOP + 82 + i * 50, w: W - 28, h: 44, color: 0x8a8a8e, text_size: 16,
          align_h: hmUI.align.CENTER_H, align_v: hmUI.align.CENTER_V,
          text_style: hmUI.text_style.WRAP, text: a + "\n" + b,
        });
        t.addEventListener(hmUI.event.CLICK_UP, () => this.tap());
      });
    }
    this.add(hmUI.widget.BUTTON, {
      x: 34, y: TOP + 304, w: W - 68, h: 30, radius: 15,
      text: st.mode === "buttons" ? "Usar gestos" : "Usar botões", text_size: 14, color: 0xcccccc,
      normal_color: BG, press_color: BG_PRESSED,
      // Deleting a widget from its own click handler freezes the band: defer.
      click_func: () => timer.createTimer(30, 0, () => this.switchMode()),
    });
  },

  switchMode() {
    const st = this.state;
    if (st.destroyed) return;
    st.mode = st.mode === "buttons" ? "gestures" : "buttons";
    saveMode(st.mode);
    this.draw();
    this.say(st.mode === "buttons" ? "Modo botões" : "Modo gestos");
  },

  /** Single tap = pause, double tap = like (waits briefly for a second tap). */
  tap() {
    const st = this.state;
    if (st.tapTimer) {
      timer.stopTimer(st.tapTimer);
      st.tapTimer = null;
      st.last = 0;
      this.send("like");
      return;
    }
    st.tapTimer = timer.createTimer(DOUBLE_TAP_MS, 0, () => {
      st.tapTimer = null;
      if (!st.destroyed) this.send("pause");
    });
  },

  /** Brief feedback in the line under the app name. */
  say(text, color) {
    this.state.info.setProperty(hmUI.prop.MORE, { text, color: color || 0xffffff });
    this.state.infoUntil = Date.now() + 2500;
  },

  showInfo(text) {
    if (Date.now() < this.state.infoUntil) return;
    this.state.info.setProperty(hmUI.prop.MORE, { text, color: 0x999999 });
  },

  send(action, params) {
    const st = this.state;
    const t = Date.now();
    if (t - st.last < MIN_GAP_MS) return;
    st.last = t;
    const done = { next: "Próximo vídeo", prev: "Vídeo anterior", pause: "Pausar / continuar", like: "Curtido ♥" };
    pageRequest(this, messageBuilder, action.toUpperCase(), params)
      .then((res) => {
        if (action === "vol") this.say("Volume " + res.volume + "/" + res.maxVolume);
        else this.say(done[action] || "OK");
        if (res.app) st.app.setProperty(hmUI.prop.TEXT, res.app);
      })
      .catch((e) => this.say(String(e).replace("Error: ", "").slice(0, 70), 0xffb020));
  },

  status() {
    const st = this.state;
    if (!st.statusMemo) st.statusMemo = openMemo();
    poll(this, messageBuilder, "STATUS", {}, st.statusMemo)
      .then((res) => {
        // Unchanged, and the info line has nothing newer on it: nothing to draw.
        if (res === st.statusShown && Date.now() >= st.infoUntil + STATUS_S * 1000) return;
        st.statusShown = res;
        if (!res.screenOn) {
          st.app.setProperty(hmUI.prop.TEXT, "Rolê");
          this.showInfo("Tela do celular desligada");
          return;
        }
        st.app.setProperty(hmUI.prop.TEXT, res.app || "Rolê");
        this.showInfo(res.app ? (res.creator || HINT) : "Abra Shorts, Reels ou TikTok");
      })
      .catch((e) => {
        st.statusShown = null;
        st.app.setProperty(hmUI.prop.TEXT, "Rolê");
        this.showInfo(String(e).replace("Error: ", "").slice(0, 60));
      });
  },
});
