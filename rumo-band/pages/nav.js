import { DEVICE_WIDTH } from "../utils/config/device";
import { showCrash } from "../utils/crash";
import { pageRequest } from "../utils/format";
import { dist, mins, turnInfo } from "../utils/geo";

const { messageBuilder } = getApp()._options.globalData;

const W = DEVICE_WIDTH;
const TOP = 30;
const IMG = 110;
const POLL_MS = 1500;
const WARN_M = 40; // vibrate this close to a turn
const ARRIVED_M = 15;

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
    if (typeof hmApp.setScreenKeep === "function") hmApp.setScreenKeep(true);
  } catch (e) {
    // fine
  }
}

/** Turn-by-turn guidance from OsmAnd: arrow, distance, street, what's left. */
Page({
  state: {
    destroyed: false, tick: null, w: {}, turnKey: "", warned: false, arrived: false,
    wasNavigating: false, stopArmed: 0, lastBright: 0,
  },

  build() {
    this.state.destroyed = false;
    try {
      const w = this.state.w;
      w.dest = hmUI.createWidget(hmUI.widget.TEXT, {
        x: 10, y: TOP, w: W - 20, h: 22, color: 0x888888, text_size: 14,
        align_h: hmUI.align.CENTER_H, align_v: hmUI.align.CENTER_V,
        text_style: hmUI.text_style.ELLIPSIS, text: "",
      });
      w.img = hmUI.createWidget(hmUI.widget.IMG, {
        x: (W - IMG) / 2, y: TOP + 26, w: IMG, h: IMG, src: "turn/straight.png",
      });
      w.exit = hmUI.createWidget(hmUI.widget.TEXT, {
        x: (W - IMG) / 2, y: TOP + 26 + Math.round(IMG * 0.42) - 16, w: IMG, h: 32,
        color: 0xffffff, text_size: 24, align_h: hmUI.align.CENTER_H, align_v: hmUI.align.CENTER_V, text: "",
      });
      w.dist = hmUI.createWidget(hmUI.widget.TEXT, {
        x: 6, y: TOP + 140, w: W - 12, h: 50, color: 0xffffff, text_size: 40,
        align_h: hmUI.align.CENTER_H, align_v: hmUI.align.CENTER_V, text: "",
      });
      w.words = hmUI.createWidget(hmUI.widget.TEXT, {
        x: 6, y: TOP + 190, w: W - 12, h: 26, color: 0x3cd28c, text_size: 17,
        align_h: hmUI.align.CENTER_H, align_v: hmUI.align.CENTER_V,
        text_style: hmUI.text_style.ELLIPSIS, text: "Calculando rota...",
      });
      w.street = hmUI.createWidget(hmUI.widget.TEXT, {
        x: 8, y: TOP + 216, w: W - 16, h: 44, color: 0xcccccc, text_size: 15,
        align_h: hmUI.align.CENTER_H, align_v: hmUI.align.TOP,
        text_style: hmUI.text_style.WRAP, text: "",
      });
      w.left = hmUI.createWidget(hmUI.widget.TEXT, {
        x: 6, y: TOP + 262, w: W - 12, h: 24, color: 0x999999, text_size: 15,
        align_h: hmUI.align.CENTER_H, align_v: hmUI.align.CENTER_V, text: "",
      });
      w.stop = hmUI.createWidget(hmUI.widget.BUTTON, {
        x: 30, y: TOP + 292, w: W - 60, h: 36, radius: 18, text: "Encerrar", text_size: 15,
        color: 0xffffff, normal_color: 0x3a2224, press_color: 0x5a3034,
        click_func: () => this.stop(),
      });
      keepScreenOn();
      this.state.lastBright = Date.now();
      this.poll();
      this.state.tick = timer.createTimer(POLL_MS, POLL_MS, () => this.poll());
    } catch (e) {
      showCrash("nav", e);
    }
  },

  onDestroy() {
    const st = this.state;
    st.destroyed = true;
    if (st.tick) timer.stopTimer(st.tick);
    try {
      if (typeof hmSetting !== "undefined" && hmSetting.setBrightScreenCancel) hmSetting.setBrightScreenCancel();
      if (typeof hmApp.setScreenKeep === "function") hmApp.setScreenKeep(false);
    } catch (e) {
      // fine
    }
  },

  text(key, value) {
    this.state.w[key].setProperty(hmUI.prop.TEXT, value);
  },

  poll() {
    const st = this.state;
    if (Date.now() - st.lastBright > 5 * 60 * 1000) {
      keepScreenOn();
      st.lastBright = Date.now();
    }
    pageRequest(this, messageBuilder, "STATUS")
      .then((s) => this.show(s))
      .catch((e) => this.text("words", String(e).replace("Error: ", "").slice(0, 40)));
  },

  show(s) {
    const st = this.state;
    if (!s.navigating) {
      if (st.tick) timer.stopTimer(st.tick);
      st.tick = null;
      this.text("dist", "");
      this.text("exit", "");
      this.text("left", "");
      this.text("street", st.wasNavigating ? "" : "Volte e escolha um destino.");
      this.text("words", st.arrived ? "Você chegou!" : "Rota encerrada");
      st.w.img.setProperty(hmUI.prop.SRC, "turn/arrive.png");
      return;
    }
    st.wasNavigating = true;
    this.text("dest", s.dest || "");
    this.text("left", [dist(s.leftDistance), mins(s.leftTime)].filter((x) => x).join(" · "));

    if (s.leftDistance != null && s.leftDistance <= ARRIVED_M) {
      if (!st.arrived) vibrate(25);
      st.arrived = true;
      st.w.img.setProperty(hmUI.prop.SRC, "turn/arrive.png");
      this.text("exit", "");
      this.text("dist", "");
      this.text("words", "Você chegou!");
      this.text("street", s.dest || "");
      return;
    }

    const t = s.turn;
    if (!t) {
      this.text("words", "Comece a andar");
      this.text("dist", "");
      return;
    }
    const info = turnInfo(t);
    st.w.img.setProperty(hmUI.prop.SRC, info.img);
    this.text("exit", t.type === 13 || t.type === 14 ? String(t.exit || "") : "");
    this.text("dist", dist(t.distance));
    this.text("words", info.words);
    this.text("street", t.street || "");

    // One buzz when a turn gets close; again for the next one.
    const key = t.type + "|" + t.street;
    if (key !== st.turnKey) {
      st.turnKey = key;
      st.warned = t.distance <= WARN_M; // don't buzz for a turn we're already at
    }
    if (!st.warned && t.distance <= WARN_M && t.type !== 1) {
      st.warned = true;
      vibrate(25);
    }
  },

  stop() {
    const st = this.state;
    if (Date.now() - st.stopArmed > 3000) {
      st.stopArmed = Date.now();
      st.w.stop.setProperty(hmUI.prop.MORE, { text: "Toque de novo" });
      timer.createTimer(3000, 0, () => {
        if (!st.destroyed) st.w.stop.setProperty(hmUI.prop.MORE, { text: "Encerrar" });
      });
      return;
    }
    pageRequest(this, messageBuilder, "STOP").then(() => {
      timer.createTimer(30, 0, () => { if (!st.destroyed) hmApp.goBack(); });
    });
  },
});
