// Page navigation that ignores repeated taps/swipes: several gotoPage calls in
// quick succession stack pages and can crash the Band 7.
const MIN_INTERVAL_MS = 800;

function shared() {
  const g = getApp()._options.globalData;
  if (!g.nav) g.nav = { last: 0 };
  return g.nav;
}

export function go(url, param) {
  const nav = shared();
  const t = Date.now();
  if (t - nav.last < MIN_INTERVAL_MS) return false;
  nav.last = t;
  hmApp.gotoPage({ url, param: JSON.stringify(param || {}) });
  return true;
}
