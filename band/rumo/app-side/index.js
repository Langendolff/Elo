import { MessageBuilder } from "../shared/message";
import { reply } from "./sig";

// The Elo app on the phone talks to OsmAnd (offline maps and routing).
const BRIDGE = "http://127.0.0.1:8765";

const messageBuilder = new MessageBuilder();

async function bridgeGet(path) {
  const res = await fetch({ url: BRIDGE + path, method: "GET" });
  return typeof res.body === "string" ? JSON.parse(res.body) : res.body;
}

const enc = encodeURIComponent;
const ROUTES = {
  STATUS: () => "/nav/status",
  PLACES: () => "/nav/places",
  SEARCH: (p) => "/nav/search?q=" + enc(p.q),
  GO: (p) => "/nav/go?lat=" + p.lat + "&lon=" + p.lon + "&name=" + enc(p.name || "Destino") +
    (p.mode ? "&mode=" + enc(p.mode) : ""),
  // No params: read. mode / vibe: change and read back.
  PREFS: (p) => "/nav/prefs?" + (p.mode ? "mode=" + enc(p.mode) + "&" : "") + (p.vibe ? "vibe=" + enc(p.vibe) : ""),
  STOP: () => "/nav/stop",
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
