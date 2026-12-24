// Signature of an answer, so the band can poll with "since" and get
// { same: true } back instead of the whole answer when nothing changed
// (see utils/cache.js on the band). `now` is left out: it changes on every
// call, and the band only needs its new value. Same file in every band app.

function hash(s) {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0;
  return h.toString(36) + s.length.toString(36);
}

export function signature(result) {
  if (!result || typeof result !== "object" || Array.isArray(result)) return hash(JSON.stringify(result));
  const rest = {};
  Object.keys(result).forEach((k) => {
    if (k !== "now") rest[k] = result[k];
  });
  return hash(JSON.stringify(rest));
}

/** The response for `result`, given the signature the band already has. */
export function reply(result, since) {
  const sig = signature(result);
  if (since && since === sig) return { same: true, now: result && result.now };
  return { result, sig };
}
