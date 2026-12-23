import { DEVICE_WIDTH } from "../utils/config/device";
import { showCrash } from "../utils/crash";
import { pageRequest } from "../utils/format";

const { messageBuilder } = getApp()._options.globalData;

const W = DEVICE_WIDTH; // 194 on Band 7
const TOP = 30; // clear of the rounded top edge
const BG = 0x1c1c1e;
const BG_PRESSED = 0x3a3a3c;
const ACCENT = 0xff6f61;
const ACCENT_PRESSED = 0xc8504a;
const STATUS_S = 4;
const MIN_GAP_MS = 350; // ignore double taps/swipes

/**
 * Rolê: remote control for short videos playing on the phone. Swipe up for
 * the next video, down for the previous one, like the feed itself.
 */
Page({
  state: { destroyed: false, tick: null, app: null, info: null, flash: null, last: 0, flashUntil: 0 },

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

      const button = (y, h, text, action, accent) =>
        hmUI.createWidget(hmUI.widget.BUTTON, {
          x: 10, y, w: W - 20, h, radius: 14, text, text_size: 20, color: 0xffffff,
          normal_color: accent ? ACCENT : BG, press_color: accent ? ACCENT_PRESSED : BG_PRESSED,
          click_func: () => this.send(action),
        });
      button(TOP + 60, 50, "Anterior", "prev");
      button(TOP + 118, 70, "Pausar", "pause", true);
      button(TOP + 196, 50, "Próximo", "next");

      const small = (x, w, text, action, params) =>
        hmUI.createWidget(hmUI.widget.BUTTON, {
          x, y: TOP + 254, w, h: 44, radius: 12, text, text_size: 20, color: 0xffffff,
          normal_color: BG, press_color: BG_PRESSED,
          click_func: () => this.send(action, params),
        });
      small(10, 50, "-", "vol", { dir: "down" });
      small(66, 62, "Curtir", "like");
      small(134, 50, "+", "vol", { dir: "up" });

      st.flash = hmUI.createWidget(hmUI.widget.TEXT, {
        x: 6, y: TOP + 302, w: W - 12, h: 30, color: 0x777777, text_size: 13,
        align_h: hmUI.align.CENTER_H, align_v: hmUI.align.CENTER_V,
        text_style: hmUI.text_style.WRAP, text: "Deslize ↑ próximo · ↓ anterior",
      });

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
    this.state.destroyed = true;
    if (this.state.tick) timer.stopTimer(this.state.tick);
    if (typeof hmApp.unregisterGestureEvent === "function") hmApp.unregisterGestureEvent();
    if (typeof hmSetting !== "undefined" && hmSetting.setBrightScreenCancel) hmSetting.setBrightScreenCancel();
  },

  say(text, color) {
    this.state.flash.setProperty(hmUI.prop.MORE, { text, color: color || 0xcccccc });
    this.state.flashUntil = Date.now() + 2500;
  },

  send(action, params) {
    const st = this.state;
    const t = Date.now();
    if (t - st.last < MIN_GAP_MS) return;
    st.last = t;
    const done = { next: "Próximo vídeo", prev: "Vídeo anterior", pause: "Pausar / continuar", like: "Curtido" };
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
    pageRequest(this, messageBuilder, "STATUS")
      .then((res) => {
        if (!res.screenOn) {
          st.app.setProperty(hmUI.prop.TEXT, "Rolê");
          st.info.setProperty(hmUI.prop.TEXT, "Tela do celular desligada");
          return;
        }
        st.app.setProperty(hmUI.prop.TEXT, res.app || "Rolê");
        st.info.setProperty(hmUI.prop.TEXT, res.app ? (res.creator || "") : "Abra Shorts, Reels ou TikTok");
        if (Date.now() > st.flashUntil) {
          st.flash.setProperty(hmUI.prop.MORE, { text: "Deslize ↑ próximo · ↓ anterior", color: 0x777777 });
        }
      })
      .catch((e) => {
        st.app.setProperty(hmUI.prop.TEXT, "Rolê");
        st.info.setProperty(hmUI.prop.TEXT, String(e).replace("Error: ", "").slice(0, 60));
      });
  },
});
