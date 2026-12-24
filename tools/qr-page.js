#!/usr/bin/env node
// Builds every band app with `zeus preview` and writes one page with all the
// install QR codes, to scan with the Zepp app.
//
// usage: mise exec -- node tools/qr-page.js [app ...]   (default: every folder in band/)
// output: band/qr.html (the QR codes expire after 7 days, like zeus preview's)
//
// zeus only draws the QR in the terminal and never prints the link, so this
// script runs the real `zeus preview` with itself preloaded (node -r), wrapping
// zeus's qrcode-terminal to catch the link it draws.

const fs = require("fs");
const path = require("path");
const { execFileSync, spawnSync } = require("child_process");

const ROOT = path.resolve(__dirname, "..");
const BAND = path.join(ROOT, "band");
const OUT = path.join(BAND, "qr.html");
const TARGET = "band7";
const MARK = "@@ELO_PREVIEW_URL@@";

function zeusDir() {
  const bin = execFileSync("sh", ["-c", "command -v zeus"], { encoding: "utf8" }).trim();
  if (!bin) throw new Error("zeus not found: run with `mise exec -- node tools/qr-page.js`");
  return path.resolve(fs.realpathSync(bin), "..", ".."); // .../@zeppos/zeus-cli
}

// ---------------------------------------------------------------- child: one app
// Preloaded (node -r) into the real `zeus preview`: wraps qrcode-terminal so the
// link it is asked to draw is also printed on a marked line.
if (process.env.ELO_QR_HOOK) {
  const Module = require("module");
  const load = Module._load;
  Module._load = function (request, ...rest) {
    const mod = load.call(this, request, ...rest);
    if (request === "qrcode-terminal" && !mod.__elo) {
      const generate = mod.generate.bind(mod);
      mod.generate = (url, ...a) => { console.log(MARK + url); return generate(url, ...a); };
      mod.__elo = true;
    }
    return mod;
  };
  return;
}

// ---------------------------------------------------------------- parent
const zeus = zeusDir();
const QRCode = require(path.join(zeus, "node_modules", "qrcode-terminal", "vendor", "QRCode"));
const QRLevel = require(path.join(zeus, "node_modules", "qrcode-terminal", "vendor", "QRCode", "QRErrorCorrectLevel"));

function qrSvg(text) {
  const qr = new QRCode(-1, QRLevel.M);
  qr.addData(text);
  qr.make();
  const n = qr.getModuleCount(), q = 4; // quiet zone
  let d = "";
  for (let r = 0; r < n; r++)
    for (let c = 0; c < n; c++)
      if (qr.modules[r][c]) d += `M${c + q} ${r + q}h1v1h-1z`;
  const s = n + 2 * q;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${s} ${s}" shape-rendering="crispEdges"><rect width="${s}" height="${s}" fill="#fff"/><path d="${d}" fill="#000"/></svg>`;
}

const esc = (s) => String(s).replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[ch]);

const wanted = process.argv.slice(2);
const apps = fs.readdirSync(BAND)
  .filter((d) => fs.existsSync(path.join(BAND, d, "app.json")))
  .filter((d) => !wanted.length || wanted.includes(d))
  .sort();
if (!apps.length) { console.error("no apps found"); process.exit(1); }

const cards = [];
for (const dir of apps) {
  const appDir = path.join(BAND, dir);
  const app = JSON.parse(fs.readFileSync(path.join(appDir, "app.json"), "utf8")).app;
  process.stdout.write(`${app.appName} (band/${dir}) ... `);
  if (!fs.existsSync(path.join(appDir, "node_modules"))) {
    execFileSync("npm", ["install", "--silent"], { cwd: appDir, stdio: "inherit" });
  }
  const run = spawnSync(process.execPath, ["-r", __filename, path.join(zeus, "bin", "main.js"), "preview", "-t", TARGET], {
    cwd: appDir, encoding: "utf8", env: { ...process.env, ELO_QR_HOOK: "1" }, stdio: ["ignore", "pipe", "pipe"],
  });
  const line = (run.stdout || "").split("\n").find((l) => l.includes(MARK));
  const url = line && line.slice(line.indexOf(MARK) + MARK.length).trim();
  if (!url) {
    console.log("failed");
    process.stderr.write((run.stdout || "") + (run.stderr || ""));
  } else {
    console.log("ok");
  }
  const iconPath = path.join(appDir, "assets", TARGET, "icon.png");
  const icon = fs.existsSync(iconPath) ? fs.readFileSync(iconPath).toString("base64") : "";
  cards.push({ name: app.appName, version: app.version.name, dir, icon, url });
}

const made = new Date();
const expires = new Date(made.getTime() + 7 * 864e5);
const fmt = (d) => d.toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" });

const html = `<!DOCTYPE html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Elo: instalar os apps da pulseira</title>
<style>
  :root { color-scheme: light dark; --bg: #f4f4f2; --card: #fff; --fg: #1b1b1b; --muted: #6b6b6b; --line: #e2e2de; }
  @media (prefers-color-scheme: dark) { :root { --bg: #141414; --card: #1f1f1f; --fg: #eee; --muted: #9a9a9a; --line: #2e2e2e; } }
  * { box-sizing: border-box; }
  body { margin: 0; padding: 32px 24px 48px; background: var(--bg); color: var(--fg); font: 15px/1.45 system-ui, sans-serif; }
  header { max-width: 1100px; margin: 0 auto 24px; }
  h1 { font-size: 22px; margin: 0 0 6px; }
  header p { margin: 0; color: var(--muted); }
  main { max-width: 1100px; margin: 0 auto; display: grid; grid-template-columns: repeat(auto-fill, minmax(240px, 1fr)); gap: 16px; }
  .card { background: var(--card); border: 1px solid var(--line); border-radius: 14px; padding: 16px; break-inside: avoid; }
  .head { display: flex; align-items: center; gap: 12px; margin-bottom: 12px; }
  .head img { width: 40px; height: 40px; border-radius: 50%; background: #000; }
  .name { font-weight: 600; }
  .meta { color: var(--muted); font-size: 13px; }
  .qr svg { display: block; width: 100%; height: auto; border-radius: 8px; }
  .fail { aspect-ratio: 1; display: grid; place-items: center; text-align: center; color: var(--muted); border: 1px dashed var(--line); border-radius: 8px; padding: 16px; }
  @media print { body { background: #fff; color: #000; padding: 0; } .card { border-color: #ccc; } }
</style>
</head>
<body>
<header>
  <h1>Apps da pulseira</h1>
  <p>No app Zepp, leia o QR code com o modo de desenvolvedor ativo. Gerado em ${fmt(made)}; os códigos valem até ${fmt(expires)}.</p>
</header>
<main>
${cards.map((c) => `  <section class="card">
    <div class="head">${c.icon ? `<img src="data:image/png;base64,${c.icon}" alt="">` : ""}<div><div class="name">${esc(c.name)}</div><div class="meta">v${esc(c.version)} · band/${esc(c.dir)}</div></div></div>
    <div class="qr">${c.url ? qrSvg(c.url) : `<div class="fail">Falhou ao gerar.<br>Rode <code>zeus preview</code> na pasta para ver o erro.</div>`}</div>
  </section>`).join("\n")}
</main>
</body>
</html>
`;

fs.writeFileSync(OUT, html);
const failed = cards.filter((c) => !c.url).length;
console.log(`\n${path.relative(ROOT, OUT)}: ${cards.length - failed} QR codes${failed ? `, ${failed} failed` : ""}`);
process.exit(failed ? 1 : 0);
