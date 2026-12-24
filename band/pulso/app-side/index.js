import { MessageBuilder } from "../shared/message";
import { reply } from "./sig";

// The Android bridge app (BandBridge) listens here, on the phone itself.
const BRIDGE = "http://127.0.0.1:8765";

const messageBuilder = new MessageBuilder();

async function bridgeGet(path) {
  const res = await fetch({ url: BRIDGE + path, method: "GET" });
  return typeof res.body === "string" ? JSON.parse(res.body) : res.body;
}

// Device-side method name -> bridge path.
const ROUTES = {
  STATUS: () => "/status",
  HEALTH: () => "/health",
  LYRICS: () => "/lyrics",
  ART: (p) => "/art.tga?size=" + (p.size || 80),
  CONTROL: (p) =>
    "/control/" + p.action +
    (p.id ? "?id=" + encodeURIComponent(p.id) : p.ms != null ? "?ms=" + Math.floor(p.ms) : ""),
  BROWSE: (p) =>
    "/browse?id=" + encodeURIComponent(p.id || "") +
    "&offset=" + (p.offset || 0) + "&limit=" + (p.limit || 20),
};

AppSideService({
  onInit() {
    messageBuilder.listen(() => {});

    messageBuilder.on("request", async (ctx) => {
      const req = messageBuilder.buf2Json(ctx.request.payload);
      const route = ROUTES[req.method];
      if (!route) {
        ctx.response({ data: { error: "unknown method " + req.method } });
        return;
      }
      try {
        const result = await bridgeGet(route(req.params || {}));
        ctx.response({ data: reply(result, req.since) });
      } catch (e) {
        // Most likely the bridge app is not running, or loopback HTTP is blocked.
        ctx.response({ data: { error: "bridge: " + String(e) } });
      }
    });
  },
  onRun() {},
  onDestroy() {},
});
