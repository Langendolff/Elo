import { MessageBuilder } from "../shared/message";
import { reply } from "./sig";

// The Elo app on the phone performs the swipes and taps on the video app.
const BRIDGE = "http://127.0.0.1:8765";

const messageBuilder = new MessageBuilder();

async function bridgeGet(path) {
  const res = await fetch({ url: BRIDGE + path, method: "GET" });
  return typeof res.body === "string" ? JSON.parse(res.body) : res.body;
}

const ACTIONS = ["status", "next", "prev", "pause", "like", "vol"];

AppSideService({
  onInit() {
    messageBuilder.listen(() => {});
    messageBuilder.on("request", async (ctx) => {
      const req = messageBuilder.buf2Json(ctx.request.payload);
      const action = String(req.method || "").toLowerCase();
      if (ACTIONS.indexOf(action) < 0) {
        ctx.response({ data: { error: "unknown method " + req.method } });
        return;
      }
      const dir = req.params && req.params.dir ? "?dir=" + encodeURIComponent(req.params.dir) : "";
      try {
        ctx.response({ data: reply(await bridgeGet("/reels/" + action + dir), req.since) });
      } catch (e) {
        ctx.response({ data: { error: "Elo: " + String(e) } });
      }
    });
  },
  onRun() {},
  onDestroy() {},
});
