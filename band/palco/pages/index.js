import { DEVICE_WIDTH } from "../utils/config/device";
import { showCrash } from "../utils/crash";
import { pageRequest } from "../utils/format";

const { messageBuilder } = getApp()._options.globalData;

const W = DEVICE_WIDTH; // 194 on Band 7
const TOP = 30;
const BG = 0x1c1c1e;
const BG_PRESSED = 0x3a3a3c;
const ACCENT = 0xa064f0;
const ACCENT_PRESSED = 0x7a46c0;
const GREEN = 0x3ddc84;
const AMBER = 0xffb020;
const RED = 0xff5a5f;
const STATUS_S = 3;
const MIN_GAP_MS = 250;
const WARN_S = [300, 60, 0]; // vibrate when this much time is left
const KEEP = "palco";

function vibrate(scene) {
  try {
    const v = hmSensor.createSensor(hmSensor.id.VIBRATE);
    v.stop();
    v.scene = scene;
    v.start();
  } catch (e) {
    // no vibration available
  }
}

function keepScreenOn() {
  try {
    if (typeof hmSetting !== "undefined" && hmSetting.setBrightScreen) hmSetting.setBrightScreen(600);
  } catch (e) {
    // fine
  }
}

/** Timer and slide count survive leaving the app: {dur s, acc ms, since ms or 0, slide}. */
function loadKeep() {
  try {
    const k = JSON.parse(hmFS.SysProGetChars(KEEP) || "{}");
    return { dur: k.dur || 15 * 60, acc: k.acc || 0, since: k.since || 0, slide: k.slide || 1 };
  } catch (e) {
    return { dur: 15 * 60, acc: 0, since: 0, slide: 1 };
  }
}

function saveKeep(k) {
  try {
    hmFS.SysProSetChars(KEEP, JSON.stringify(k));
  } catch (e) {
    // not kept; fine
  }
}

function clock(s) {
  const neg = s < 0;
  s = Math.abs(s);
  const m = Math.floor(s / 60);
  const r = s % 60;
  return (neg ? "+" : "") + m + ":" + (r < 10 ? "0" : "") + r;
}

/**
 * Palco: slide remote. The phone is a Bluetooth keyboard for the computer;
 * the band sends the keys through Elo. Swipe up = next, down = previous.
 * The timer runs on the band and vibrates at 5 min, 1 min and time up.
 */
Page({
  state: {
    destroyed: false, tick: null, info: null, time: null, slide: null, play: null,
    keep: null, infoUntil: 0, last: 0, left: null, statusAt: 0, brightAt: 0,
  },

  build() {
    this.state.destroyed = false;
    try {
      const st = this.state;
      st.keep = loadKeep();
      st.info = hmUI.createWidget(hmUI.widget.TEXT, {
        x: 8, y: TOP, w: W - 16, h: 24, color: 0x999999, text_size: 15,
        align_h: hmUI.align.CENTER_H, align_v: hmUI.align.CENTER_V,
        text_style: hmUI.text_style.ELLIPSIS, text: "Conectando...",
      });
      st.time = hmUI.createWidget(hmUI.widget.TEXT, {
        x: 8, y: TOP + 24, w: W - 16, h: 52, color: 0xffffff, text_size: 44,
        align_h: hmUI.align.CENTER_H, align_v: hmUI.align.CENTER_V, text: "",
      });
      st.time.addEventListener(hmUI.event.CLICK_UP, () => this.toggleTimer());
      st.slide = hmUI.createWidget(hmUI.widget.TEXT, {
        x: 8, y: TOP + 76, w: W - 16, h: 18, color: 0x777777, text_size: 13,
        align_h: hmUI.align.CENTER_H, align_v: hmUI.align.CENTER_V, text: "",
      });

      // Timer row: shorter, start/pause, reset, longer.
      let x = 8;
      const small = (w, text, fn) => {
        const b = hmUI.createWidget(hmUI.widget.BUTTON, {
          x, y: TOP + 98, w, h: 36, radius: 10, text, text_size: text.length > 1 ? 14 : 20, color: 0xffffff,
          normal_color: BG, press_color: BG_PRESSED, click_func: fn,
        });
        x += w + 4;
        return b;
      };
      small(30, "-", () => this.adjust(-1));
      st.play = small(58, "Iniciar", () => this.toggleTimer());
      small(48, "Zerar", () => this.resetTimer());
      small(30, "+", () => this.adjust(1));

      hmUI.createWidget(hmUI.widget.BUTTON, {
        x: 8, y: TOP + 142, w: W - 16, h: 94, radius: 16, text: "Próximo", text_size: 24, color: 0xffffff,
        normal_color: ACCENT, press_color: ACCENT_PRESSED, click_func: () => this.send("next"),
      });
      const half = (W - 16 - 6) / 2;
      const pair = (y, h, size, a, b) => {
        hmUI.createWidget(hmUI.widget.BUTTON, {
          x: 8, y, w: half, h, radius: 12, text: a[0], text_size: size, color: 0xffffff,
          normal_color: BG, press_color: BG_PRESSED, click_func: () => this.send(a[1]),
        });
        hmUI.createWidget(hmUI.widget.BUTTON, {
          x: 8 + half + 6, y, w: half, h, radius: 12, text: b[0], text_size: size, color: 0xffffff,
          normal_color: BG, press_color: BG_PRESSED, click_func: () => this.send(b[1]),
        });
      };
      pair(TOP + 242, 48, 17, ["Anterior", "prev"], ["Tela preta", "black"]);
      pair(TOP + 296, 32, 14, ["Iniciar", "start"], ["Sair", "stop"]);

      if (typeof hmApp.registerGestureEvent === "function") {
        hmApp.registerGestureEvent((event) => {
          if (event === hmApp.gesture.UP) { this.send("next"); return true; }
          if (event === hmApp.gesture.DOWN) { this.send("prev"); return true; }
          return false;
        });
      }

      this.drawTimer();
      this.status();
      st.tick = timer.createTimer(1000, 1000, () => this.onTick());
    } catch (e) {
      showCrash("index", e);
    }
  },

  onDestroy() {
    const st = this.state;
    st.destroyed = true;
    if (st.tick) timer.stopTimer(st.tick);
    if (typeof hmApp.unregisterGestureEvent === "function") hmApp.unregisterGestureEvent();
    if (typeof hmSetting !== "undefined" && hmSetting.setBrightScreenCancel) hmSetting.setBrightScreenCancel();
  },

  onTick() {
    const st = this.state;
    if (st.destroyed) return;
    const now = Date.now();
    this.drawTimer();
    if (now - st.statusAt >= STATUS_S * 1000) this.status();
    // While presenting, keep the band's screen on.
    if (now - st.brightAt > 60000) {
      st.brightAt = now;
      keepScreenOn();
    }
  },

  // ------------------------------------------------------------ timer

  elapsed() {
    const k = this.state.keep;
    return k.acc + (k.since ? Date.now() - k.since : 0);
  },

  drawTimer() {
    const st = this.state;
    const k = st.keep;
    const left = Math.ceil((k.dur * 1000 - this.elapsed()) / 1000);
    const started = k.since || k.acc > 0;
    const color = !started ? 0x999999 : left < 0 ? RED : left <= 60 ? AMBER : 0xffffff;
    st.time.setProperty(hmUI.prop.MORE, { text: clock(left), color });
    st.play.setProperty(hmUI.prop.MORE, { text: k.since ? "Pausar" : started ? "Seguir" : "Iniciar" });
    st.slide.setProperty(hmUI.prop.TEXT, "Slide " + k.slide);
    // Vibrate when crossing 5 min, 1 min and zero, only while running.
    if (k.since && st.left !== null) {
      WARN_S.forEach((s) => {
        if (st.left > s && left <= s) {
          vibrate(s === 0 ? 27 : 25);
          this.say(s === 0 ? "Tempo esgotado" : "Faltam " + s / 60 + " min", s === 0 ? RED : AMBER);
        }
      });
    }
    st.left = left;
  },

  toggleTimer() {
    const k = this.state.keep;
    if (k.since) {
      k.acc += Date.now() - k.since;
      k.since = 0;
    } else {
      k.since = Date.now();
    }
    saveKeep(k);
    this.drawTimer();
  },

  resetTimer() {
    const k = this.state.keep;
    k.acc = 0;
    k.since = 0;
    k.slide = 1;
    this.state.left = null;
    saveKeep(k);
    this.drawTimer();
    this.say("Zerado");
  },

  /** ±1 min up to 10 min, ±5 min above. */
  adjust(dir) {
    const k = this.state.keep;
    const step = (dir > 0 ? k.dur < 600 : k.dur <= 600) ? 60 : 300;
    k.dur = Math.max(60, Math.min(180 * 60, k.dur + dir * step));
    this.state.left = null; // no warning just for changing the time
    saveKeep(k);
    this.drawTimer();
  },

  // ------------------------------------------------------------ keys

  say(text, color) {
    this.state.info.setProperty(hmUI.prop.MORE, { text, color: color || 0xffffff });
    this.state.infoUntil = Date.now() + 1500;
  },

  send(key) {
    const st = this.state;
    const t = Date.now();
    if (t - st.last < MIN_GAP_MS) return;
    st.last = t;
    const k = st.keep;
    // Count right away so fast taps stay in step; undone if the key did not go.
    const before = k.slide;
    if (key === "next") k.slide += 1;
    if (key === "prev") k.slide = Math.max(1, k.slide - 1);
    if (key === "start") k.slide = 1;
    this.drawTimer();
    const done = { next: "Próximo", prev: "Anterior", black: "Tela preta", start: "Iniciar (F5)", stop: "Sair (Esc)" };
    pageRequest(this, messageBuilder, "PRESS", { key })
      .then((res) => {
        if (res.ok) {
          this.say(done[key] + " ✓", GREEN);
          saveKeep(k);
        } else {
          k.slide = before;
          this.drawTimer();
          this.say(res.error || "Não enviado", AMBER);
          vibrate(24);
        }
      })
      .catch((e) => {
        k.slide = before;
        this.drawTimer();
        this.say(String(e).replace("Error: ", "").slice(0, 60), AMBER);
      });
  },

  status() {
    const st = this.state;
    st.statusAt = Date.now();
    pageRequest(this, messageBuilder, "STATUS")
      .then((res) => {
        if (Date.now() < st.infoUntil) return;
        const color = res.state === "on" ? GREEN : res.state === "wait" ? 0x999999 : AMBER;
        st.info.setProperty(hmUI.prop.MORE, { text: (res.state === "on" ? "● " : "") + res.name, color });
      })
      .catch(() => {
        if (Date.now() >= st.infoUntil) st.info.setProperty(hmUI.prop.MORE, { text: "Elo indisponível", color: AMBER });
      });
  },
});
