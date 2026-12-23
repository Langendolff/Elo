import { DEVICE_WIDTH } from "../utils/config/device";
import { showCrash } from "../utils/crash";
import { go } from "../utils/nav";
import { ago, kindOf, pageRequest, until } from "../utils/format";

const logger = DeviceRuntimeCore.HmLogger.getLogger("claude_band");
const { messageBuilder } = getApp()._options.globalData;

const W = DEVICE_WIDTH; // 194 on Band 7
const ACCENT = 0xd97757;
const BG = 0x1c1c1e;
const BG_PRESSED = 0x3a3a3c;
const BAR_X = 12;
const BAR_W = W - 24;
const LIST_Y = 160;
const ROW_H = 76;
const ROW_GAP = 6;
const REFRESH_S = 20;

function barColor(p) {
  if (p >= 90) return 0xff453a;
  if (p >= 70) return 0xff9f0a;
  return ACCENT;
}

Page({
  state: {
    destroyed: false,
    w: {},
    rows: [], // widgets of the event list (rebuilt when events change)
    newestId: -1,
    tick: null,
  },

  build() {
    this.state.destroyed = false;
    try {
      this.buildPage();
    } catch (e) {
      showCrash("index", e);
    }
  },

  onDestroy() {
    this.state.destroyed = true;
    if (this.state.tick) timer.stopTimer(this.state.tick);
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
    w.five = windowRow(12, "5 horas");
    w.week = windowRow(76, "Semana");
    w.updated = text({ x: BAR_X, y: 132, w: BAR_W, h: 18, color: 0x555555, text_size: 12, align_h: hmUI.align.LEFT });

    w.empty = text({
      x: 8, y: LIST_Y + 10, w: W - 16, h: 40, color: 0x777777, text_size: 16,
      align_h: hmUI.align.CENTER_H, text: "Carregando...",
    });

    this.refresh();
    this.state.tick = timer.createTimer(REFRESH_S * 1000, REFRESH_S * 1000, () => this.refresh());
  },

  refresh() {
    pageRequest(this, messageBuilder, "USAGE")
      .then((res) => this.drawUsage(res))
      .catch((e) => this.state.w.updated.setProperty(hmUI.prop.TEXT, "Ponte indisponível"));
    pageRequest(this, messageBuilder, "EVENTS", { limit: 15, text: 90 })
      .then((res) => this.drawEvents(res))
      .catch((e) => {
        logger.log("events failed: " + e);
        this.state.w.empty.setProperty(hmUI.prop.TEXT, "Ponte indisponível");
      });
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

  drawEvents(res) {
    const st = this.state;
    const events = res.events || [];
    const newest = events.length ? events[0].id : 0;
    if (newest === st.newestId) {
      return; // nothing new; keep the list (and the scroll position)
    }
    st.newestId = newest;
    st.rows.forEach((x) => hmUI.deleteWidget(x));
    st.rows = [];
    st.w.empty.setProperty(hmUI.prop.TEXT, events.length ? "" : "Nenhum aviso ainda");

    const add = (type, o) => {
      const x = hmUI.createWidget(type, o);
      st.rows.push(x);
      return x;
    };
    let y = LIST_Y;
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
        text: k.label + " · " + ago(res.now - e.ts) + (e.project ? " · " + e.project : ""),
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
              this.state.newestId = -1;
              this.refresh();
            })
            .catch(() => {}),
      });
    }
  },
});
