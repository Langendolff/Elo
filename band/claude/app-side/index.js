import { MessageBuilder } from "../shared/message";
import { reply } from "./sig";

// The Pulso bridge app on the phone keeps the Claude Code feed.
const BRIDGE = "http://127.0.0.1:8765";

const messageBuilder = new MessageBuilder();

async function bridgeGet(path) {
  const res = await fetch({ url: BRIDGE + path, method: "GET" });
  return typeof res.body === "string" ? JSON.parse(res.body) : res.body;
}

const ROUTES = {
  EVENTS: (p) => "/claude/events?limit=" + (p.limit || 15) + "&text=" + (p.text || 90),
  EVENT: (p) => "/claude/event?id=" + encodeURIComponent(p.id),
  USAGE: () => "/claude/usage",
  CLEAR: () => "/claude/clear",
  PENDING: () => "/claude/pending",
  REPLY: (p) => "/claude/reply?id=" + encodeURIComponent(p.id) + "&value=" + encodeURIComponent(p.value),
  REMOTE: (p) => "/claude/remote?on=" + (p.on ? 1 : 0),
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
        ctx.response({ data: { error: "bridge: " + String(e) } });
      }
    });
  },
  onRun() {},
  onDestroy() {},
});
