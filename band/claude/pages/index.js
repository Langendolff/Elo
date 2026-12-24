import { DEVICE_WIDTH } from "../utils/config/device";
import { showCrash } from "../utils/crash";
import { followLaunch, go } from "../utils/nav";
import { ago, kindOf, pageRequest, until } from "../utils/format";
import { openMemo, poll } from "../utils/cache";

const logger = DeviceRuntimeCore.HmLogger.getLogger("claude_band");
const { messageBuilder } = getApp()._options.globalData;

const W = DEVICE_WIDTH; // 194 on Band 7
const TOP = 30; // the Band 7's rounded top edge hides the first pixels
const ACCENT = 0xd97757;
const ASK_COLOR = 0xff9f0a;
const BG = 0x1c1c1e;
const BG_PRESSED = 0x3a3a3c;
const BAR_X = 12;
const BAR_W = W - 24;
const REMOTE_Y = TOP + 140;
const LIST_Y = TOP + 192;
const ROW_H = 76;
const ROW_GAP = 6;
const REFRESH_S = 20; // usage + events
const PENDING_S = 4; // questions, while "Responder pela pulseira" is on

function barColor(p) {
  if (p >= 90) return 0xff453a;
  if (p >= 70) return 0xff9f0a;
  return ACCENT;
}

function shared() {
  const g = getApp()._options.globalData;
  if (!g.claude) g.claude = { openedAsk: 0 };
  return g.claude;
}

Page({
  state: {
    destroyed: false,
    w: {},
    rows: [], // widgets of the event list (rebuilt when something changes)
    listKey: "",
    events: null,
    now: 0,
    remote: false,
    ask: null,
    tick: null,
    pendingTick: null,
    memo: null, // usage, events, pending
  },

  build() {
    this.state.destroyed = false;
    try {
      this.buildPage();
      followLaunch();
    } catch (e) {
      showCrash("index", e);
    }
  },

  onDestroy() {
    this.state.destroyed = true;
    if (this.state.tick) timer.stopTimer(this.state.tick);
    if (this.state.pendingTick) timer.stopTimer(this.state.pendingTick);
  },

  buildPage() {
    const w = this.state.w;
    const text = (o) =>
      hmUI.createWidget(hmUI.widget.TEXT, Object.assign({
        align_v: hmUI.align.CENTER_V, text: "",
      }, o));

    // ---- usage card
    const windowRow = (y, label) => {
      text({ x: BAR_X, y, w: 100, h: 20, color: 0xaaaaaa, text_size: 15, align_h: hmUI.align.LEFT, text: label });
      const pct = text({ x: W - BAR_X - 70, y, w: 70, h: 20, color: 0xffffff, text_size: 16, align_h: hmUI.align.RIGHT });
      hmUI.createWidget(hmUI.widget.FILL_RECT, { x: BAR_X, y: y + 24, w: BAR_W, h: 8, radius: 4, color: 0x3a3a3c });
      const bar = hmUI.createWidget(hmUI.widget.FILL_RECT, { x: BAR_X, y: y + 24, w: 0, h: 8, radius: 4, color: ACCENT });
      const reset = text({ x: BAR_X, y: y + 34, w: BAR_W, h: 18, color: 0x777777, text_size: 13, align_h: hmUI.align.LEFT });
      return { pct, bar, reset, y: y + 24 };
    };
    w.five = windowRow(TOP, "5 horas");
    w.week = windowRow(TOP + 62, "Semana");
    w.updated = text({ x: BAR_X, y: TOP + 116, w: BAR_W, h: 18, color: 0x555555, text_size: 12, align_h: hmUI.align.LEFT });

    // ---- "answer from the band" switch
    hmUI.createWidget(hmUI.widget.BUTTON, {
      x: 6, y: REMOTE_Y, w: W - 12, h: 42, radius: 21, text: "",
      normal_color: BG, press_color: BG_PRESSED, click_func: () => this.toggleRemote(),
    });
    w.remoteText = text({
      x: 16, y: REMOTE_Y, w: W - 32, h: 42, color: 0xaaaaaa, text_size: 15,
      align_h: hmUI.align.CENTER_H, text: "Responder pela pulseira: ...",
    });
    w.remoteText.addEventListener(hmUI.event.CLICK_UP, () => this.toggleRemote());

    w.empty = text({
      x: 8, y: LIST_Y + 10, w: W - 16, h: 40, color: 0x777777, text_size: 16,
      align_h: hmUI.align.CENTER_H, text: "Carregando...",
    });

    // Last usage and events seen, right away; the phone's answers replace them.
    const memo = (this.state.memo = {
      usage: openMemo("usage"),
      events: openMemo("events"),
      pending: openMemo(),
    });
    const fresh = (last) => Object.assign({}, last, { now: Date.now() });
    if (memo.usage.last) this.drawUsage(fresh(memo.usage.last));
    if (memo.events.last) this.showEvents(fresh(memo.events.last));
    this.refresh();
    this.state.tick = timer.createTimer(REFRESH_S * 1000, REFRESH_S * 1000, () => this.refresh());
    this.state.pendingTick = timer.createTimer(PENDING_S * 1000, PENDING_S * 1000, () => {
      if (this.state.remote) this.checkPending();
    });
  },

  refresh() {
    const memo = this.state.memo;
    poll(this, messageBuilder, "USAGE", {}, memo.usage)
      .then((res) => this.drawUsage(res))
      .catch(() => this.state.w.updated.setProperty(hmUI.prop.TEXT, "Ponte indisponível"));
    poll(this, messageBuilder, "EVENTS", { limit: 15, text: 90 }, memo.events)
      .then((res) => this.showEvents(res))
      .catch((e) => {
        logger.log("events failed: " + e);
        if (!this.state.events) this.state.w.empty.setProperty(hmUI.prop.TEXT, "Ponte indisponível");
      });
    if (!this.state.remote) this.checkPending();
  },

  showEvents(res) {
    this.state.events = res.events || [];
    this.state.now = res.now || Date.now();
    this.drawList();
  },

  checkPending() {
    poll(this, messageBuilder, "PENDING", {}, this.state.memo.pending)
      .then((res) => this.applyPending(res))
      .catch(() => {});
  },

  toggleRemote() {
    pageRequest(this, messageBuilder, "REMOTE", { on: !this.state.remote })
      .then((res) => this.applyPending(res))
      .catch(() => {});
  },

  applyPending(res) {
    const st = this.state;
    if (res === st.lastPending) return; // the phone said nothing changed
    st.lastPending = res;
    st.remote = !!res.remote;
    st.w.remoteText.setProperty(hmUI.prop.MORE, {
      text: "Responder pela pulseira: " + (st.remote ? "SIM" : "NÃO"),
      color: st.remote ? 0x30d158 : 0xaaaaaa,
    });
    st.ask = res.ask || null;
    this.drawList();
    // Open a new question once by itself; after that the banner stays on top.
    const g = shared();
    if (st.ask && st.ask.id !== g.openedAsk) {
      g.openedAsk = st.ask.id;
      go("pages/ask", { id: st.ask.id });
    }
  },

  drawUsage(res) {
    const w = this.state.w;
    const u = res.usage;
    const now = res.now;
    const fill = (row, win) => {
      if (!win) {
        row.pct.setProperty(hmUI.prop.TEXT, "--");
        row.reset.setProperty(hmUI.prop.TEXT, "");
        row.bar.setProperty(hmUI.prop.MORE, { x: BAR_X, y: row.y, w: 0, h: 8, radius: 4, color: ACCENT });
        return;
      }
      const p = Math.max(0, Math.min(100, win.used_percentage || 0));
      row.pct.setProperty(hmUI.prop.TEXT, Math.round(p) + "%");
      row.bar.setProperty(hmUI.prop.MORE, {
        x: BAR_X, y: row.y, w: Math.max(p > 0 ? 8 : 0, Math.round((BAR_W * p) / 100)), h: 8, radius: 4, color: barColor(p),
      });
      const left = win.resets_at * 1000 - now;
      row.reset.setProperty(hmUI.prop.TEXT, left > 0 ? "renova em " + until(left) : "renovado");
    };
    fill(w.five, u && u.five_hour);
    fill(w.week, u && u.seven_day);
    w.updated.setProperty(hmUI.prop.TEXT, u ? "atualizado há " + ago(now - u.received) : "sem dados do plano ainda");
  },

  /** Pending question banner + recent events. Rebuilt only when something changed. */
  drawList() {
    const st = this.state;
    if (!st.events) return;
    const events = st.events;
    const key = (st.ask ? "a" + st.ask.id : "") + ":" + (events.length ? events[0].id : 0) + ":" + events.length;
    if (key === st.listKey) return; // keep the list (and the scroll position)
    st.listKey = key;
    st.rows.forEach((x) => hmUI.deleteWidget(x));
    st.rows = [];
    st.w.empty.setProperty(hmUI.prop.TEXT, events.length || st.ask ? "" : "Nenhum aviso ainda");

    const add = (type, o) => {
      const x = hmUI.createWidget(type, o);
      st.rows.push(x);
      return x;
    };
    let y = LIST_Y;
    if (st.ask) {
      const ask = st.ask;
      const open = () => go("pages/ask", { id: ask.id });
      add(hmUI.widget.BUTTON, {
        x: 6, y, w: W - 12, h: 64, radius: 12, text: "",
        normal_color: 0x3d2a10, press_color: 0x5a3e18, click_func: open,
      });
      const t = add(hmUI.widget.TEXT, {
        x: 14, y, w: W - 28, h: 64, color: ASK_COLOR, text_size: 16,
        align_h: hmUI.align.CENTER_H, align_v: hmUI.align.CENTER_V,
        text_style: hmUI.text_style.WRAP,
        text: (ask.type === "question" ? "Claude pergunta" : "Claude pede permissão") + "\nToque para responder",
      });
      t.addEventListener(hmUI.event.CLICK_UP, open);
      y += 64 + ROW_GAP;
    }
    events.forEach((e) => {
      const k = kindOf(e.kind);
      const open = () => go("pages/detail", { id: e.id });
      add(hmUI.widget.BUTTON, {
        x: 6, y, w: W - 12, h: ROW_H, radius: 12, text: "",
        normal_color: BG, press_color: BG_PRESSED, click_func: open,
      });
      const head = add(hmUI.widget.TEXT, {
        x: 14, y: y + 4, w: W - 28, h: 20,
        color: k.color, text_size: 14,
        align_h: hmUI.align.LEFT, align_v: hmUI.align.CENTER_V,
        text_style: hmUI.text_style.ELLIPSIS,
        text: k.label + " · " + ago(st.now - e.ts) + (e.project ? " · " + e.project : ""),
      });
      const body = add(hmUI.widget.TEXT, {
        x: 14, y: y + 26, w: W - 28, h: 44,
        color: 0xdddddd, text_size: 15,
        align_h: hmUI.align.LEFT, align_v: hmUI.align.TOP,
        text_style: hmUI.text_style.WRAP,
        text: (e.text || e.title || "").replace(/\s+/g, " "),
      });
      head.addEventListener(hmUI.event.CLICK_UP, open);
      body.addEventListener(hmUI.event.CLICK_UP, open);
      y += ROW_H + ROW_GAP;
    });
    if (events.length) {
      add(hmUI.widget.BUTTON, {
        x: 30, y: y + 6, w: W - 60, h: 40, radius: 20,
        text: "Limpar avisos", text_size: 16,
        normal_color: 0x3a3a3c, press_color: 0x48484a,
        click_func: () =>
          pageRequest(this, messageBuilder, "CLEAR")
            .then(() => {
              this.state.listKey = "";
              this.refresh();
            })
            .catch(() => {}),
      });
    }
  },
});
