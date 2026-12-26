// Last answers from the phone, kept on the band.
//
// - A page draws the saved answer as soon as it opens, then refreshes it when
//   the phone replies, instead of showing "Carregando..." on every opening.
// - poll() sends the signature of the answer it already has: when nothing
//   changed, the phone replies { same: true } (a few bytes) instead of sending
//   the whole list again over Bluetooth. The signature comes from app-side/sig.js.
//
// Same file in every band app. Nothing here may throw: a broken cache only
// means the page waits for the phone, as before.

const MAX_BYTES = 12000; // bigger answers are not worth a flash write

function fileName(name) {
  return "cache_" + name + ".json";
}

/** Saved value for `name`, or null. */
export function loadCache(name) {
  try {
    const file = fileName(name);
    const [st, err] = hmFS.stat(file);
    if (err !== 0 || !st.size) return null;
    const buf = new Uint8Array(st.size);
    const fd = hmFS.open(file, hmFS.O_RDONLY);
    hmFS.read(fd, buf.buffer, 0, st.size);
    hmFS.close(fd);
    return JSON.parse(utf8Decode(buf));
  } catch (e) {
    return null;
  }
}

export function saveCache(name, value) {
  try {
    const bytes = utf8Encode(JSON.stringify(value));
    if (bytes.length > MAX_BYTES) return;
    const fd = hmFS.open(fileName(name), hmFS.O_CREAT | hmFS.O_RDWR | hmFS.O_TRUNC);
    hmFS.write(fd, bytes.buffer, 0, bytes.length);
    hmFS.close(fd);
  } catch (e) {
    // not saved; next opening just waits for the phone
  }
}

/**
 * Changes the saved answer `name` right away (an item the user just removed),
 * so the next opening does not show it. The signature is dropped: the phone
 * then sends the whole answer again.
 */
export function editCache(name, edit) {
  const saved = loadCache(name);
  if (!saved || saved.data === undefined) return;
  try {
    saveCache(name, { sig: "", tag: saved.tag, at: saved.at, data: edit(saved.data) });
  } catch (e) {
    // left as it was
  }
}

/**
 * State of one polled request. With a `name`, the last answer is kept on the
 * band between openings (memo.last is it, or null). Without one, it only
 * lives while the page is open. `tag` tells apart what one file holds (the
 * conversation or order it is about): a saved answer with another tag is not used.
 * `maxAgeMs`: an answer saved longer ago than this is not shown (lists whose
 * items go away on the phone, where an old copy would show things already gone).
 */
export function openMemo(name, tag, maxAgeMs) {
  let saved = name ? loadCache(name) : null;
  tag = tag || "";
  if (saved && (saved.tag || "") !== tag) saved = null;
  if (saved && maxAgeMs && !(Date.now() - (saved.at || 0) < maxAgeMs)) saved = null;
  return {
    name: name || "",
    tag,
    sig: saved && saved.sig ? saved.sig : "",
    last: saved && saved.data !== undefined ? saved.data : null,
  };
}

/**
 * Like pageRequest, for requests repeated on a timer. Resolves with the answer,
 * or with the previous one (with the phone's new `now`) when nothing changed.
 * Replies arriving after the page closed are dropped.
 */
export function poll(page, messageBuilder, method, params, memo) {
  return new Promise((resolve, reject) => {
    const since = memo.last !== null ? memo.sig : "";
    messageBuilder.request({ method, params, since }).then(
      (data) => {
        if (page.state.destroyed) return;
        if (data.error) return reject(new Error(data.error));
        if (data.same && memo.last !== null) {
          if (data.now && typeof memo.last === "object") memo.last.now = data.now;
          return resolve(memo.last);
        }
        const r = data.result;
        if (r && r.error) return reject(new Error(r.error));
        memo.sig = data.sig || "";
        memo.last = r;
        if (memo.name && memo.sig) saveCache(memo.name, { sig: memo.sig, tag: memo.tag, at: Date.now(), data: r });
        resolve(r);
      },
      (e) => {
        if (!page.state.destroyed) reject(e);
      }
    );
  });
}

// ------------------------------------------------------------ UTF-8

function utf8Encode(s) {
  const out = [];
  for (let i = 0; i < s.length; i++) {
    let c = s.charCodeAt(i);
    if (c >= 0xd800 && c < 0xdc00 && i + 1 < s.length) {
      const d = s.charCodeAt(i + 1);
      if (d >= 0xdc00 && d < 0xe000) {
        c = 0x10000 + ((c - 0xd800) << 10) + (d - 0xdc00);
        i++;
      }
    }
    if (c < 0x80) out.push(c);
    else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 63));
    else if (c < 0x10000) out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    else out.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
  }
  return new Uint8Array(out);
}

function utf8Decode(b) {
  let s = "";
  for (let i = 0; i < b.length; ) {
    const c = b[i++];
    let cp;
    if (c < 0x80) cp = c;
    else if (c < 0xe0) cp = ((c & 31) << 6) | (b[i++] & 63);
    else if (c < 0xf0) cp = ((c & 15) << 12) | ((b[i++] & 63) << 6) | (b[i++] & 63);
    else cp = ((c & 7) << 18) | ((b[i++] & 63) << 12) | ((b[i++] & 63) << 6) | (b[i++] & 63);
    if (cp >= 0x10000) {
      cp -= 0x10000;
      s += String.fromCharCode(0xd800 + (cp >> 10), 0xdc00 + (cp & 1023));
    } else {
      s += String.fromCharCode(cp);
    }
  }
  return s;
}
