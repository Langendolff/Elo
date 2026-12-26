import { DEVICE_WIDTH } from "../utils/config/device";
import { showCrash } from "../utils/crash";
import { ago, hhmm, pageRequest, parseParam } from "../utils/format";
import { editCache, openMemo, poll } from "../utils/cache";
import { appTint, drawBadge, drawProgress, stageNames } from "../utils/apps";
import { measureHeight } from "../utils/text";

const { messageBuilder } = getApp()._options.globalData;

const W = DEVICE_WIDTH;
const TOP = 30;
const PAD = 10;
const REFRESH_S = 10;
// A saved order older than this is not shown: its status has likely moved on.
const CACHE_MAX_MS = 2 * 60 * 1000;

/** One order: current status in large type, progress, and the steps seen so far. */
Page({
  state: { destroyed: false, key: "", widgets: [], tick: null, sig: null, msg: null, head: null, headText: "", memo: null },

  // Zepp OS 1.0 hands gotoPage's param to onInit; build() gets nothing.
  onInit(param) {
    this.state.key = parseParam(param).key || "";
  },

  build() {
    this.state.destroyed = false;
    try {
      this.state.msg = hmUI.createWidget(hmUI.widget.TEXT, {
        x: PAD, y: TOP + 40, w: W - 2 * PAD, h: 120, color: 0x888888, text_size: 15,
        align_h: hmUI.align.CENTER_H, align_v: hmUI.align.TOP,
        text_style: hmUI.text_style.WRAP, text: "Carregando...",
      });
      // The last order opened is kept: reopening it shows it at once.
      this.state.memo = openMemo("order", this.state.key, CACHE_MAX_MS);
      if (this.state.memo.last) this.draw(Object.assign({}, this.state.memo.last, { now: Date.now() }));
      this.refresh();
      this.state.tick = timer.createTimer(REFRESH_S * 1000, REFRESH_S * 1000, () => this.refresh());
    } catch (e) {
      showCrash("order", e);
    }
  },

  onDestroy() {
    this.state.destroyed = true;
    if (this.state.tick) timer.stopTimer(this.state.tick);
  },

  refresh() {
    poll(this, messageBuilder, "ORDER", { key: this.state.key }, this.state.memo)
      .then((o) => this.draw(o))
      .catch((e) => {
        if (!this.state.widgets.length) this.state.msg.setProperty(hmUI.prop.TEXT, String(e.message || e).slice(0, 80));
      });
  },

  hide() {
    const key = this.state.key;
    pageRequest(this, messageBuilder, "HIDE", { key })
      .then(() => {
        // Off the saved list too, or the list shows it again until the phone answers.
        editCache("list", (d) => Object.assign({}, d, { orders: (d.orders || []).filter((o) => o.key !== key) }));
      })
      .then(() => timer.createTimer(30, 0, () => { if (!this.state.destroyed) hmApp.goBack(); }))
      .catch((e) => this.state.msg.setProperty(hmUI.prop.TEXT, String(e.message || e).slice(0, 80)));
  },

  draw(o) {
    const st = this.state;
    // The "5 min" in the header changes every minute: only that text is set then.
    const headText = o.label + " · " + (o.active ? ago(o.now - o.ts) : "encerrado");
    const sig = [o.ts, o.active, o.progress, o.stage, o.eta, (o.steps || []).length].join("/");
    if (sig === st.sig) {
      if (headText !== st.headText && st.head) {
        st.headText = headText;
        st.head.setProperty(hmUI.prop.TEXT, headText);
      }
      return;
    }
    st.sig = sig;
    st.msg.setProperty(hmUI.prop.TEXT, "");
    // Deferred: never delete widgets inside the same tick as a tap on them.
    const old = st.widgets;
    st.widgets = [];
    if (old.length) timer.createTimer(30, 0, () => old.forEach((w) => hmUI.deleteWidget(w)));
    const add = (type, opts) => {
      const w = hmUI.createWidget(type, opts);
      st.widgets.push(w);
      return w;
    };

    const live = o.active && o.stage !== -1;
    const tint = live ? appTint(o.app) : 0x777777;
    const IW = W - 2 * PAD;

    drawBadge(add, o.app, PAD, TOP + 1, 28, live);
    st.headText = headText;
    st.head = add(hmUI.widget.TEXT, {
      x: PAD + 34, y: TOP, w: IW - 34, h: 30, color: 0xbbbbbb, text_size: 16,
      align_h: hmUI.align.LEFT, align_v: hmUI.align.CENTER_V,
      text_style: hmUI.text_style.ELLIPSIS, text: headText,
    });
    let y = TOP + 40;

    // Current status, large.
    const title = o.title || o.text || "";
    const tSize = title.length > 60 ? 19 : 22;
    const tH = Math.min(160, measureHeight(title, tSize, IW));
    add(hmUI.widget.TEXT, {
      x: PAD, y, w: IW, h: tH, color: live ? 0xffffff : 0x999999, text_size: tSize,
      align_h: hmUI.align.LEFT, align_v: hmUI.align.TOP, text_style: hmUI.text_style.WRAP, text: title,
    });
    y += tH + 8;

    if (o.stage === -1) {
      add(hmUI.widget.FILL_RECT, { x: PAD, y, w: 100, h: 28, radius: 14, color: 0x3a1a1a });
      add(hmUI.widget.TEXT, {
        x: PAD, y, w: 100, h: 28, color: 0xff453a, text_size: 15,
        align_h: hmUI.align.CENTER_H, align_v: hmUI.align.CENTER_V, text: "Cancelado",
      });
      y += 40;
    }

    // Expected time in a card. Its line is left out of the text below.
    const eta = o.active && o.stage !== -1 ? o.eta || "" : "";
    if (eta) {
      add(hmUI.widget.FILL_RECT, { x: PAD, y, w: IW, h: 64, radius: 14, color: 0x1c1c1e });
      add(hmUI.widget.FILL_RECT, { x: PAD, y: y + 14, w: 4, h: 36, radius: 2, color: tint });
      add(hmUI.widget.TEXT, {
        x: PAD + 14, y: y + 7, w: IW - 20, h: 20, color: 0x999999, text_size: 13,
        align_h: hmUI.align.LEFT, align_v: hmUI.align.CENTER_V,
        text: eta.indexOf("min") > 0 ? "Chega em" : "Previsão",
      });
      add(hmUI.widget.TEXT, {
        x: PAD + 14, y: y + 26, w: IW - 20, h: 32, color: 0xffffff, text_size: eta.length > 6 ? 24 : 28,
        align_h: hmUI.align.LEFT, align_v: hmUI.align.CENTER_V, text: eta,
      });
      y += 76;
    }

    const etaDigits = eta.split(/[–\s]/)[0].replace(/\D/g, "");
    const rest = o.title && o.text
      ? o.text.split(" · ").filter((p) => !etaDigits || p.replace(/\D/g, "").indexOf(etaDigits) < 0).join("\n")
      : "";
    if (rest) {
      const h = Math.min(200, measureHeight(rest, 15, IW));
      add(hmUI.widget.TEXT, {
        x: PAD, y, w: IW, h, color: 0xaaaaaa, text_size: 15,
        align_h: hmUI.align.LEFT, align_v: hmUI.align.TOP, text_style: hmUI.text_style.WRAP, text: rest,
      });
      y += h + 8;
    }

    if (live && o.progress >= 0) {
      drawProgress(add, PAD, y + 4, IW, o.progress, tint);
      y += 20;
    }

    // Stages: done in the app's color, the current one larger, the next ones dim.
    const names = stageNames(o.kind);
    if (names && o.stage > 0) {
      y += 4;
      const STEP = 30;
      names.forEach((name, i) => {
        const n = i + 1;
        const done = n <= o.stage;
        const cur = n === o.stage && o.active;
        const cy = y + i * STEP + 10; // center of the dot
        if (i < names.length - 1) {
          add(hmUI.widget.FILL_RECT, {
            x: PAD + 7, y: cy, w: 2, h: STEP, color: n < o.stage ? tint : 0x3a3a3c,
          });
        }
        const d = cur ? 16 : 10;
        add(hmUI.widget.FILL_RECT, {
          x: PAD + 8 - d / 2, y: cy - d / 2, w: d, h: d, radius: d / 2, color: done ? tint : 0x3a3a3c,
        });
        add(hmUI.widget.TEXT, {
          x: PAD + 26, y: cy - 11, w: IW - 26, h: 22,
          color: cur ? 0xffffff : done ? 0xaaaaaa : 0x5a5a5e, text_size: cur ? 17 : 15,
          align_h: hmUI.align.LEFT, align_v: hmUI.align.CENTER_V, text: name,
        });
      });
      y += names.length * STEP + 6;
    }

    // What the app said, newest first, on a thin timeline.
    const steps = (o.steps || []).slice().reverse();
    if (steps.length > 1) {
      y += 6;
      add(hmUI.widget.FILL_RECT, { x: PAD, y, w: IW, h: 1, color: 0x2c2c2e });
      y += 10;
      add(hmUI.widget.TEXT, {
        x: PAD, y, w: IW, h: 20, color: 0x777777, text_size: 13,
        align_h: hmUI.align.LEFT, align_v: hmUI.align.CENTER_V, text: "Histórico",
      });
      y += 24;
      steps.forEach((s, i) => {
        const h = Math.min(120, measureHeight(s.text, 14, IW - 16));
        const first = i === 0;
        if (i < steps.length - 1) {
          add(hmUI.widget.FILL_RECT, { x: PAD + 2, y: y + 6, w: 2, h: h + 26, color: 0x2c2c2e });
        }
        add(hmUI.widget.FILL_RECT, {
          x: PAD, y: y + 4, w: 6, h: 6, radius: 3, color: first ? tint : 0x48484a,
        });
        add(hmUI.widget.TEXT, {
          x: PAD + 16, y: y - 2, w: IW - 16, h: 18, color: 0x777777, text_size: 12,
          align_h: hmUI.align.LEFT, align_v: hmUI.align.CENTER_V, text: hhmm(s.ts),
        });
        add(hmUI.widget.TEXT, {
          x: PAD + 16, y: y + 16, w: IW - 16, h, color: first ? 0xffffff : 0x999999, text_size: 14,
          align_h: hmUI.align.LEFT, align_v: hmUI.align.TOP, text_style: hmUI.text_style.WRAP, text: s.text,
        });
        y += h + 26;
      });
    }

    y += 10;
    add(hmUI.widget.BUTTON, {
      x: 30, y, w: W - 60, h: 44, radius: 22, text: "Tirar da lista", text_size: 15,
      color: 0xffffff, normal_color: 0x3a3a3c, press_color: 0x555555,
      click_func: () => this.hide(),
    });
    y += 60;
    add(hmUI.widget.FILL_RECT, { x: 0, y, w: 1, h: 1, color: 0x000000 }); // scroll room under the button
  },
});
