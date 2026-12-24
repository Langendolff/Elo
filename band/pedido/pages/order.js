import { DEVICE_WIDTH } from "../utils/config/device";
import { showCrash } from "../utils/crash";
import { ago, hhmm, pageRequest, parseParam } from "../utils/format";
import { openMemo, poll } from "../utils/cache";
import { drawBadge, drawProgress } from "../utils/apps";
import { measureHeight } from "../utils/text";

const { messageBuilder } = getApp()._options.globalData;

const W = DEVICE_WIDTH;
const TOP = 30;
const PAD = 10;
const ACCENT = 0xffa726;
const REFRESH_S = 10;

/** One order: current status in large type, progress, and the steps seen so far. */
Page({
  state: { destroyed: false, key: "", widgets: [], tick: null, sig: null, msg: null, head: null, headText: "", memo: null },

  build(param) {
    this.state.destroyed = false;
    try {
      this.state.key = parseParam(param).key || "";
      this.state.msg = hmUI.createWidget(hmUI.widget.TEXT, {
        x: PAD, y: TOP + 40, w: W - 2 * PAD, h: 120, color: 0x888888, text_size: 15,
        align_h: hmUI.align.CENTER_H, align_v: hmUI.align.TOP,
        text_style: hmUI.text_style.WRAP, text: "Carregando...",
      });
      // The last order opened is kept: reopening it shows it at once.
      this.state.memo = openMemo("order", this.state.key);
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
    pageRequest(this, messageBuilder, "HIDE", { key: this.state.key })
      .then(() => timer.createTimer(30, 0, () => { if (!this.state.destroyed) hmApp.goBack(); }))
      .catch((e) => this.state.msg.setProperty(hmUI.prop.TEXT, String(e.message || e).slice(0, 80)));
  },

  draw(o) {
    const st = this.state;
    // The "5 min" in the header changes every minute: only that text is set then.
    const headText = o.label + " · " + (o.active ? ago(o.now - o.ts) : "encerrado");
    const sig = o.ts + "/" + o.active + "/" + o.progress + "/" + (o.steps || []).length;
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

    drawBadge(add, o.app, PAD, TOP + 4, 22);
    st.headText = headText;
    st.head = add(hmUI.widget.TEXT, {
      x: PAD + 28, y: TOP, w: W - 2 * PAD - 28, h: 30, color: 0xcccccc, text_size: 16,
      align_h: hmUI.align.LEFT, align_v: hmUI.align.CENTER_V,
      text_style: hmUI.text_style.ELLIPSIS, text: headText,
    });
    let y = TOP + 40;

    const title = o.title || o.text || "";
    const tSize = title.length > 60 ? 18 : 21;
    const tH = Math.min(150, measureHeight(title, tSize, W - 2 * PAD));
    add(hmUI.widget.TEXT, {
      x: PAD, y, w: W - 2 * PAD, h: tH, color: o.active ? 0xffffff : 0x999999, text_size: tSize,
      align_h: hmUI.align.LEFT, align_v: hmUI.align.TOP, text_style: hmUI.text_style.WRAP, text: title,
    });
    y += tH + 6;

    if (o.title && o.text) {
      const h = Math.min(200, measureHeight(o.text, 15, W - 2 * PAD));
      add(hmUI.widget.TEXT, {
        x: PAD, y, w: W - 2 * PAD, h, color: 0xaaaaaa, text_size: 15,
        align_h: hmUI.align.LEFT, align_v: hmUI.align.TOP, text_style: hmUI.text_style.WRAP, text: o.text,
      });
      y += h + 6;
    }
    if (o.active && o.progress >= 0) {
      drawProgress(add, PAD, y + 4, W - 2 * PAD, o.progress, ACCENT);
      y += 16;
    }

    const steps = (o.steps || []).slice().reverse();
    if (steps.length > 1) {
      y += 8;
      add(hmUI.widget.TEXT, {
        x: PAD, y, w: W - 2 * PAD, h: 22, color: ACCENT, text_size: 14,
        align_h: hmUI.align.LEFT, align_v: hmUI.align.CENTER_V, text: "ETAPAS",
      });
      y += 26;
      steps.forEach((s, i) => {
        const h = Math.min(120, measureHeight(s.text, 14, W - 2 * PAD - 46));
        add(hmUI.widget.TEXT, {
          x: PAD, y, w: 44, h: 20, color: i === 0 ? 0xffffff : 0x777777, text_size: 13,
          align_h: hmUI.align.LEFT, align_v: hmUI.align.TOP, text: hhmm(s.ts),
        });
        add(hmUI.widget.TEXT, {
          x: PAD + 46, y, w: W - 2 * PAD - 46, h, color: i === 0 ? 0xffffff : 0x999999, text_size: 14,
          align_h: hmUI.align.LEFT, align_v: hmUI.align.TOP, text_style: hmUI.text_style.WRAP, text: s.text,
        });
        y += h + 8;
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
