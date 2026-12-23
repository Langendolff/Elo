import { DEVICE_WIDTH } from "../utils/config/device";
import { showCrash } from "../utils/crash";
import { parseParam } from "../utils/format";
import { sendReply } from "../utils/send";

const { messageBuilder } = getApp()._options.globalData;

const W = DEVICE_WIDTH; // 194 on Band 7
const TOP = 30;
const ACCENT = 0x5ac8fa;
const MULTI_TAP_MS = 1000; // tap the same key again within this to cycle letters
const SHOWN = 64; // characters visible above the keys

// Old-phone keypad (multi-tap). Accents follow the plain letters.
const KEYS = [
  { label: ".,?!", chars: ".,?!:-1" },
  { label: "abc", chars: "abcçãáâà2" },
  { label: "def", chars: "deféê3" },
  { label: "ghi", chars: "ghií4" },
  { label: "jkl", chars: "jkl5" },
  { label: "mno", chars: "mnoóôõ6" },
  { label: "pqrs", chars: "pqrs7" },
  { label: "tuv", chars: "tuvú8" },
  { label: "wxyz", chars: "wxyz9" },
  { label: "Aa", action: "shift" },
  { label: "espaço", chars: " 0" },
  { label: "apagar", action: "back" },
];

const KEY_W = 58;
const KEY_H = 46;
const KEY_GAP = 4;
const KEYS_X = Math.floor((W - 3 * KEY_W - 2 * KEY_GAP) / 2);
const KEYS_Y = TOP + 78;
const SEND_Y = KEYS_Y + 4 * (KEY_H + KEY_GAP) + 4;

/** Write a reply with an old-phone keypad. Param: { key, title } */
Page({
  state: {
    destroyed: false, key: "", title: "",
    text: "", pending: -1, lastTap: 0, idx: 0, shift: false, sending: false,
    display: null, shiftBtn: null,
  },

  onInit(param) {
    const p = parseParam(param);
    this.state.key = p.key || "";
    this.state.title = p.title || "";
  },

  build() {
    this.state.destroyed = false;
    try {
      this.buildPage();
    } catch (e) {
      showCrash("keyboard", e);
    }
  },

  onDestroy() {
    this.state.destroyed = true;
  },

  buildPage() {
    const st = this.state;
    hmUI.createWidget(hmUI.widget.FILL_RECT, { x: 6, y: TOP, w: W - 12, h: 70, radius: 10, color: 0x1c1c1e });
    st.display = hmUI.createWidget(hmUI.widget.TEXT, {
      x: 12, y: TOP + 4, w: W - 24, h: 62, color: 0xffffff, text_size: 15,
      align_h: hmUI.align.LEFT, align_v: hmUI.align.TOP,
      text_style: hmUI.text_style.WRAP, text: "",
    });

    KEYS.forEach((k, i) => {
      const col = i % 3;
      const row = Math.floor(i / 3);
      const btn = hmUI.createWidget(hmUI.widget.BUTTON, {
        x: KEYS_X + col * (KEY_W + KEY_GAP), y: KEYS_Y + row * (KEY_H + KEY_GAP),
        w: KEY_W, h: KEY_H, radius: 10,
        text: k.label, text_size: k.label.length > 4 ? 14 : 17,
        color: 0xffffff, normal_color: k.action ? 0x3a3a3c : 0x2c2c2e, press_color: 0x5a5a5e,
        click_func: () => this.tap(i),
      });
      if (k.action === "shift") st.shiftBtn = btn;
    });

    hmUI.createWidget(hmUI.widget.BUTTON, {
      x: 10, y: SEND_Y, w: W - 20, h: 42, radius: 21,
      text: "Enviar", text_size: 17, color: 0x000000,
      normal_color: ACCENT, press_color: 0xa8e1fb,
      click_func: () => this.send(),
    });
    this.render();
  },

  /** Upper case at the start of the text or of a sentence, or when shift is on. */
  upper() {
    const st = this.state;
    if (st.shift) return true;
    const t = st.text.replace(/ +$/, "");
    return t.length === 0 || /[.?!]$/.test(t);
  },

  tap(i) {
    const st = this.state;
    if (st.sending) return;
    const k = KEYS[i];
    const now = Date.now();
    if (k.action === "back") {
      st.text = st.text.slice(0, -1);
      st.pending = -1;
    } else if (k.action === "shift") {
      st.shift = !st.shift;
      st.pending = -1;
      st.shiftBtn.setProperty(hmUI.prop.MORE, { text: st.shift ? "AA" : "Aa" });
    } else if (st.pending === i && now - st.lastTap < MULTI_TAP_MS) {
      // Same key again: swap the last letter for the next one on this key.
      st.idx = (st.idx + 1) % k.chars.length;
      const was = st.text.slice(-1);
      st.text = st.text.slice(0, -1);
      const c = k.chars[st.idx];
      st.text += was !== was.toLowerCase() ? c.toUpperCase() : c;
    } else {
      st.idx = 0;
      const c = k.chars[0];
      st.text += this.upper() ? c.toUpperCase() : c;
      if (st.shift && c !== " ") {
        st.shift = false;
        st.shiftBtn.setProperty(hmUI.prop.MORE, { text: "Aa" });
      }
      st.pending = i;
    }
    st.lastTap = now;
    if (st.text.length > 1000) st.text = st.text.slice(0, 1000);
    this.render();
  },

  render(message) {
    const st = this.state;
    let shown;
    if (message) shown = message;
    else if (!st.text) shown = "Para " + st.title + "\n(toque nas teclas)";
    else {
      shown = st.text.length > SHOWN ? "…" + st.text.slice(-SHOWN) : st.text;
      shown += "|";
    }
    st.display.setProperty(hmUI.prop.MORE, { text: shown, color: message || !st.text ? 0x999999 : 0xffffff });
  },

  send() {
    const st = this.state;
    const text = st.text.trim();
    if (!text || st.sending) return;
    st.sending = true;
    this.render("Enviando...");
    sendReply(this, messageBuilder, st.key, text, (msg) => {
      if (msg.indexOf("Enviado") !== 0) st.sending = false; // let them retry
      this.render(msg);
    });
  },
});
