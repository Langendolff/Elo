// On-device cache of album covers (device-format TGA files in the app's data dir).
//
// Each album gets its own file name. Reusing one name for different images
// doesn't work: the system caches decoded images by path, so the old cover
// would keep showing. Per-album names also mean a cover is downloaded once.

const MAX_COVERS = 12;
const INDEX = "covers.json";

// IMG resolves paths from the assets dir; the data dir is ../../data/<APPID>/.
// Computed lazily: nothing in this module may throw at import time.
let appHex = null;

export function imgPath(name) {
  if (!appHex) appHex = ("00000000" + hmApp.packageInfo().appId.toString(16).toUpperCase()).slice(-8);
  return "../../data/" + appHex + "/" + name;
}

export function coverName(key) {
  let h = 5381;
  for (let i = 0; i < key.length; i++) h = ((h << 5) + h + key.charCodeAt(i)) >>> 0;
  return "c" + h.toString(16) + ".png";
}

function known() {
  const g = getApp()._options.globalData;
  if (!g.covers) g.covers = {};
  return g.covers;
}

export function hasCover(name) {
  if (known()[name]) return true;
  try {
    const [st, err] = hmFS.stat(name);
    return err === 0 && st.size > 0;
  } catch (e) {
    return false;
  }
}

export function saveCover(name, base64) {
  writeBytes(name, base64ToBytes(base64));
  known()[name] = true;
  touch(name);
}

/** Marks a cover as recently used and evicts the oldest beyond MAX_COVERS. */
export function touch(name) {
  const g = getApp()._options.globalData;
  if (!g.coverIndex) g.coverIndex = readIndex();
  const index = g.coverIndex;
  // Already the most recent: nothing to change, so no flash write.
  if (index.length && index[index.length - 1] === name) return;
  const list = index.filter((n) => n !== name);
  list.push(name);
  g.coverIndex = list;
  while (list.length > MAX_COVERS) {
    const old = list.shift();
    delete known()[old];
    try { hmFS.remove(old); } catch (e) { /* already gone */ }
  }
  writeBytes(INDEX, asciiBytes(JSON.stringify(list)));
}

// ------------------------------------------------------------ helpers

function readIndex() {
  try {
    const [st, err] = hmFS.stat(INDEX);
    if (err !== 0 || !st.size) return [];
    const buf = new Uint8Array(st.size);
    const fd = hmFS.open(INDEX, hmFS.O_RDONLY);
    hmFS.read(fd, buf.buffer, 0, st.size);
    hmFS.close(fd);
    let s = "";
    for (let i = 0; i < buf.length; i++) s += String.fromCharCode(buf[i]);
    const list = JSON.parse(s);
    return Array.isArray(list) ? list : [];
  } catch (e) {
    return [];
  }
}

function writeBytes(name, bytes) {
  const fd = hmFS.open(name, hmFS.O_CREAT | hmFS.O_RDWR | hmFS.O_TRUNC);
  hmFS.write(fd, bytes.buffer, 0, bytes.length);
  hmFS.close(fd);
}

function asciiBytes(s) {
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i) & 0xff;
  return out;
}

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

function base64ToBytes(str) {
  const LOOKUP = {};
  for (let i = 0; i < B64.length; i++) LOOKUP[B64[i]] = i;
  const clean = str.replace(/=+$/, "");
  const out = new Uint8Array(Math.floor((clean.length * 3) / 4));
  let o = 0;
  for (let i = 0; i < clean.length; i += 4) {
    const a = LOOKUP[clean[i]], b = LOOKUP[clean[i + 1]];
    const c = LOOKUP[clean[i + 2]], d = LOOKUP[clean[i + 3]];
    out[o++] = (a << 2) | (b >> 4);
    if (c !== undefined) out[o++] = ((b & 15) << 4) | (c >> 2);
    if (d !== undefined) out[o++] = ((c & 3) << 6) | d;
  }
  return out;
}
