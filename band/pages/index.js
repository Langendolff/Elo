import { DEVICE_WIDTH } from "../utils/config/device";

const logger = DeviceRuntimeCore.HmLogger.getLogger("band_remote");
const { messageBuilder } = getApp()._options.globalData;

const W = DEVICE_WIDTH; // 194 on Band 7
const ACCENT = 0xfc6950;
const ACCENT_PRESSED = 0xfeb4a8;

Page({
  state: { title: null, artist: null, info: null, timer: null },

  build() {
    this.state.title = hmUI.createWidget(hmUI.widget.TEXT, {
      x: 8, y: 40, w: W - 16, h: 80,
      color: 0xffffff, text_size: 24,
      align_h: hmUI.align.CENTER_H, align_v: hmUI.align.CENTER_V,
      text_style: hmUI.text_style.WRAP,
      text: "Conectando...",
    });
    this.state.artist = hmUI.createWidget(hmUI.widget.TEXT, {
      x: 8, y: 122, w: W - 16, h: 40,
      color: 0xaaaaaa, text_size: 20,
      align_h: hmUI.align.CENTER_H, align_v: hmUI.align.CENTER_V,
      text_style: hmUI.text_style.ELLIPSIS,
      text: "",
    });

    const btn = (y, text, action) =>
      hmUI.createWidget(hmUI.widget.BUTTON, {
        x: 17, y, w: W - 34, h: 48, radius: 24,
        text, text_size: 22,
        normal_color: ACCENT, press_color: ACCENT_PRESSED,
        click_func: () => this.control(action),
      });
    btn(176, "Play / Pause", "toggle");
    btn(232, "Próxima", "next");
    btn(288, "Anterior", "prev");

    this.state.info = hmUI.createWidget(hmUI.widget.TEXT, {
      x: 4, y: 340, w: W - 8, h: 24,
      color: 0x666666, text_size: 14,
      align_h: hmUI.align.CENTER_H, align_v: hmUI.align.CENTER_V,
      text: "",
    });

    this.refresh();
    this.state.timer = timer.createTimer(3000, 3000, () => this.refresh());
  },

  onDestroy() {
    if (this.state.timer) timer.stopTimer(this.state.timer);
  },

  request(method, params) {
    return messageBuilder.request({ method, params }).then((data) => {
      if (data.error) throw new Error(data.error);
      return data.result;
    });
  },

  refresh() {
    this.request("STATUS")
      .then((s) => {
        if (s.error) {
          this.show("Abra o Symfonium", s.error);
          return;
        }
        this.show(s.title || "(sem título)", s.artist || "", s.state);
      })
      .catch((e) => {
        logger.log("status failed: " + e);
        this.show("Ponte indisponível", "", String(e).slice(0, 60));
      });
  },

  control(action) {
    this.request("CONTROL", { action })
      .then(() => this.refresh())
      .catch((e) => this.show("Erro", "", String(e).slice(0, 60)));
  },

  show(title, artist, info) {
    this.state.title.setProperty(hmUI.prop.TEXT, title);
    this.state.artist.setProperty(hmUI.prop.TEXT, artist || "");
    this.state.info.setProperty(hmUI.prop.TEXT, info || "");
  },
});
