// List rows kept between refreshes.
//
// Deleting every widget and drawing the list again on each change makes the
// Band 7 stall and blink, and the scroll jumps. Here each row's widgets are
// made once and later only the properties that changed are set. The rows that
// fit on screen are drawn at once; the rest a moment later, so the page shows
// up before the whole list is built.
//
// Same file in every band app that has lists.

const FIRST = 5; // rows drawn right away; the screen shows about 4

/** Kept by the page, one per list. */
export function createList() {
  return { rows: [], gen: 0 };
}

/**
 * Makes `list` show `items`.
 *
 * spec.parts: [[key, widgetType], ...] in drawing order (background first).
 * spec.view(item, i, row): { key: props } with the full properties of each
 *   part; `hidden: true` in a part's props hides it. Use `row.tap` as the
 *   button's click_func: it opens the row's current item.
 * spec.tapParts: keys of the TEXT / FILL_RECT parts that also open the item.
 * spec.open(item): what a tap does.
 */
export function syncRows(page, list, items, spec) {
  const gen = ++list.gen;
  const n = items.length;
  const fillUpTo = (end) => {
    for (let i = 0; i < end; i++) {
      if (list.rows[i]) update(list.rows[i], items[i], i, spec);
      else list.rows[i] = make(items[i], i, spec);
    }
  };
  fillUpTo(Math.min(n, FIRST));
  if (n > FIRST) {
    timer.createTimer(30, 0, () => {
      if (page.state.destroyed || gen !== list.gen) return;
      fillUpTo(n);
    });
  }
  // Rows no longer needed. Deferred: a tap handler may be running on them.
  const gone = list.rows.splice(n);
  if (gone.length) {
    timer.createTimer(30, 0, () => gone.forEach((r) => r.all.forEach((w) => hmUI.deleteWidget(w))));
  }
}

function make(item, i, spec) {
  const row = { item, w: {}, all: [], memo: {}, shown: {} };
  row.tap = () => spec.open(row.item);
  const view = spec.view(item, i, row);
  spec.parts.forEach(([key, type]) => {
    const props = clean(view[key]);
    const w = hmUI.createWidget(type, props);
    row.w[key] = w;
    row.all.push(w);
    row.memo[key] = JSON.stringify(props);
    row.shown[key] = !view[key].hidden;
    if (!row.shown[key]) w.setProperty(hmUI.prop.VISIBLE, false);
  });
  (spec.tapParts || []).forEach((key) => row.w[key].addEventListener(hmUI.event.CLICK_UP, row.tap));
  return row;
}

function update(row, item, i, spec) {
  row.item = item;
  const view = spec.view(item, i, row);
  spec.parts.forEach(([key]) => {
    const shown = !view[key].hidden;
    if (shown !== row.shown[key]) {
      row.shown[key] = shown;
      row.w[key].setProperty(hmUI.prop.VISIBLE, shown);
    }
    if (!shown) return; // its looks are set again when it shows
    const props = clean(view[key]);
    const json = JSON.stringify(props);
    if (json === row.memo[key]) return;
    row.memo[key] = json;
    row.w[key].setProperty(hmUI.prop.MORE, props);
  });
}

function clean(props) {
  if (!props.hidden && !("hidden" in props)) return props;
  const out = {};
  Object.keys(props).forEach((k) => {
    if (k !== "hidden") out[k] = props[k];
  });
  return out;
}

/** Sets a widget property only when it differs from the last value set through here. */
export function setOnce(memo, key, widget, prop, value) {
  const v = typeof value === "object" ? JSON.stringify(value) : value;
  if (memo[key] === v) return;
  memo[key] = v;
  widget.setProperty(prop, value);
}
