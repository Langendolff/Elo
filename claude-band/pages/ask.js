import { DEVICE_WIDTH } from "../utils/config/device";
import { showCrash } from "../utils/crash";
import { measureHeight } from "../utils/text";
import { pageRequest } from "../utils/format";

const { messageBuilder } = getApp()._options.globalData;

const W = DEVICE_WIDTH; // 194 on Band 7
const TOP = 30;
const X = 10;
const TW = W - 2 * X;
const GAP = 8;
const GREEN = 0x30d158;
const RED = 0xff453a;
const ORANGE = 0xff9f0a;

/**
 * Answers the pending Claude Code permission request or question.
 * Param: { id } (only used to notice the question changed).
 */
Page({
  state: { destroyed: false, ask: null, widgets: [], y: TOP, qi: 0, answers: {}, picked: {}, sent: false },

  build() {
    this.state.destroyed = false;
    try {
      this.message("Carregando...");
      pageRequest(this, messageBuilder, "PENDING")
        .then((res) => {
          if (!res.ask) return this.message("Nenhuma pergunta pendente.\n(Ela pode ter sido respondida no PC.)");
          this.state.ask = res.ask;
          this.draw();
        })
        .catch((e) => this.message("Erro: " + String(e).slice(0, 60)));
    } catch (e) {
      showCrash("ask", e);
    }
  },

  onDestroy() {
    this.state.destroyed = true;
  },

  // ------------------------------------------------------------ drawing helpers

  clear() {
    this.state.widgets.forEach((w) => hmUI.deleteWidget(w));
    this.state.widgets = [];
    this.state.y = TOP;
  },

  add(type, o) {
    const w = hmUI.createWidget(type, o);
    this.state.widgets.push(w);
    return w;
  },

  text(str, size, color, maxChars) {
    let s = String(str || "");
    if (maxChars && s.length > maxChars) s = s.slice(0, maxChars) + "…";
    const h = measureHeight(s, size, TW) + 4;
    this.add(hmUI.widget.TEXT, {
      x: X, y: this.state.y, w: TW, h, color, text_size: size,
      align_h: hmUI.align.LEFT, align_v: hmUI.align.TOP,
      text_style: hmUI.text_style.WRAP, text: s,
    });
    this.state.y += h + GAP;
  },

  /** A tappable row whose label wraps (BUTTON text does not). */
  button(label, color, bg, handler) {
    // Defer: a tap handler that deletes its own widget freezes the band.
    const onTap = () => timer.createTimer(30, 0, () => {
      if (!this.state.destroyed) handler();
    });
    const h = Math.max(44, measureHeight(label, 16, TW - 20) + 16);
    const y = this.state.y;
    this.add(hmUI.widget.BUTTON, {
      x: 6, y, w: W - 12, h, radius: 14, text: "",
      normal_color: bg, press_color: 0x48484a, click_func: onTap,
    });
    const t = this.add(hmUI.widget.TEXT, {
      x: 16, y, w: W - 32, h, color, text_size: 16,
      align_h: hmUI.align.CENTER_H, align_v: hmUI.align.CENTER_V,
      text_style: hmUI.text_style.WRAP, text: label,
    });
    t.addEventListener(hmUI.event.CLICK_UP, onTap);
    this.state.y += h + GAP;
  },

  message(str) {
    this.clear();
    this.state.y = 120;
    this.add(hmUI.widget.TEXT, {
      x: X, y: 120, w: TW, h: 120, color: 0xaaaaaa, text_size: 16,
      align_h: hmUI.align.CENTER_H, align_v: hmUI.align.TOP,
      text_style: hmUI.text_style.WRAP, text: str,
    });
  },

  // ------------------------------------------------------------ screens

  draw() {
    const a = this.state.ask;
    this.clear();
    if (a.type === "question") return this.drawQuestion();
    this.text("Permissão" + (a.project ? " · " + a.project : ""), 15, ORANGE);
    this.text(a.tool || "Ferramenta", 18, 0xffffff);
    if (a.summary) this.text(a.summary, 15, 0xcccccc, 600);
    this.button("Permitir", 0x000000, GREEN, () => this.send("allow"));
    this.button("Negar", 0xffffff, RED, () => this.send("deny"));
    this.button("Responder no PC", 0xdddddd, 0x2c2c2e, () => this.send("pc"));
  },

  drawQuestion() {
    const st = this.state;
    const qs = st.ask.questions || [];
    const q = qs[st.qi];
    if (!q) return this.send(JSON.stringify(st.answers));
    const head = (q.header || "Pergunta") + (qs.length > 1 ? " (" + (st.qi + 1) + "/" + qs.length + ")" : "");
    this.text(head + (st.ask.project ? " · " + st.ask.project : ""), 15, ORANGE);
    this.text(q.question, 17, 0xffffff, 500);
    if (q.multiSelect) this.text("Escolha uma ou mais e confirme", 13, 0x888888);
    (q.options || []).forEach((label) => {
      const on = !!st.picked[label];
      const shown = q.multiSelect ? (on ? "[x] " : "[  ] ") + label : label;
      this.button(shown, on ? 0x000000 : 0xffffff, on ? ORANGE : 0x2c2c2e, () => {
        if (!q.multiSelect) return this.answer(q, label);
        st.picked[label] = !st.picked[label];
        this.draw();
      });
    });
    if (q.multiSelect) {
      this.button("Confirmar", 0x000000, GREEN, () => {
        const chosen = (q.options || []).filter((l) => st.picked[l]);
        if (chosen.length) this.answer(q, chosen.join(", "));
      });
    }
    this.button("Responder no PC", 0xdddddd, 0x2c2c2e, () => this.send("pc"));
  },

  answer(q, value) {
    const st = this.state;
    st.answers[q.question] = value;
    st.picked = {};
    st.qi += 1;
    this.draw();
  },

  send(value) {
    const st = this.state;
    if (st.sent) return;
    st.sent = true;
    this.message("Enviando...");
    pageRequest(this, messageBuilder, "REPLY", { id: st.ask.id, value })
      .then(() => {
        this.message(value === "pc" ? "Ok, responda no PC." : "Enviado ✓");
        timer.createTimer(1200, 0, () => {
          if (!st.destroyed) hmApp.goBack();
        });
      })
      .catch((e) => {
        st.sent = false;
        this.message("Não deu: " + String(e).replace("Error: ", "").slice(0, 80));
      });
  },
});
