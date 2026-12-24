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

/**
 * Opened by another band app (the Avisos inbox) with hmApp.startApp({ url, param }):
 * Zepp OS 1.0 hands the param to App.onCreate, not to the page. The first page
 * calls this; when the launch asked for an inner page ({ open, param }), it goes
 * there, so swiping back lands on this app's list. Runs once per launch.
 */
export function followLaunch() {
  const g = getApp()._options.globalData;
  const raw = g.launch;
  g.launch = null;
  if (!raw) return;
  let p = null;
  try {
    p = typeof raw === "string" ? JSON.parse(raw) : raw;
  } catch (e) {
    return;
  }
  if (!p || !p.open) return;
  // Navigating from inside build() is unreliable; leave the page a moment first.
  const t = timer.createTimer(150, 0, () => {
    timer.stopTimer(t);
    go(p.open, p.param);
  });
}
