import { MessageBuilder } from "../shared/message";
import { reply } from "./sig";

// The Elo app on the phone reads WhatsApp, Telegram, Instagram and Discord notifications and sends replies.
const BRIDGE = "http://127.0.0.1:8765";

const messageBuilder = new MessageBuilder();

async function bridgeGet(path) {
  const res = await fetch({ url: BRIDGE + path, method: "GET" });
  return typeof res.body === "string" ? JSON.parse(res.body) : res.body;
}

const enc = encodeURIComponent;
const ROUTES = {
  CHATS: () => "/msg/chats",
  CHAT: (p) => "/msg/chat?key=" + enc(p.key) + "&limit=" + (p.limit || 20),
  REPLY: (p) => "/msg/reply?key=" + enc(p.key) + "&text=" + enc(p.text),
  READ: (p) => "/msg/read?key=" + enc(p.key),
  DISMISS: (p) => "/msg/dismiss?key=" + enc(p.key),
  REPLIES: () => "/msg/replies",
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
