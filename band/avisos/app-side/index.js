import { MessageBuilder } from "../shared/message";
import { reply } from "./sig";

// The Elo app on the phone keeps the list of notices (messages, orders, Claude).
const BRIDGE = "http://127.0.0.1:8765";

const messageBuilder = new MessageBuilder();

async function bridgeGet(path) {
  const res = await fetch({ url: BRIDGE + path, method: "GET" });
  return typeof res.body === "string" ? JSON.parse(res.body) : res.body;
}

const enc = encodeURIComponent;
const ROUTES = {
  LIST: () => "/inbox/list",
  OPEN: (p) => "/inbox/open?id=" + enc(p.id),
  HIDE: (p) => "/inbox/hide?id=" + enc(p.id),
  CLEAR: () => "/inbox/clear",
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
        ctx.response({ data: reply(await bridgeGet(route(req.params || {})), req.since) });
      } catch (e) {
        ctx.response({ data: { error: "Elo: " + String(e) } });
      }
    });
  },
  onRun() {},
  onDestroy() {},
});
