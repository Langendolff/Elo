// Trama: a quiet face in pearl and silver with one accent colour, made to be
// worn with a pearl-grey nylon strap and a silver frame. The images come from
// tools/make_watchface.py; the numbers below are the geometry it prints and
// must stay in step with it.

const G = {
  digitW: 68,
  timeX: 29,
  hourY: 86,
  minY: 188,
  dateY: 58,
  weekX: 43,
  dayX: 87,
  monthX: 113,
  goalX: 33,
  goalY: 293,
  iconY: 306,
  numY: 320,
  cols: [40, 97, 154], // centres of steps, heart, battery
  colW: 56
}

const range = (n, from) => Array.from({ length: n }, (_, i) => i + from)
const set = (dir, n, from = 0) => range(n, from).map((i) => `${dir}/${i}.png`)

const HOUR = set('hour', 10)
const MIN = set('min', 10)
const AOD = set('aod', 10)
const SMALL = set('small', 10)
const DAY = set('day', 10)
const WEEK = set('week', 7, 1)
const MONTH = set('month', 12, 1)
const GOAL = set('goal', 11)

function date(level) {
  hmUI.createWidget(hmUI.widget.IMG_WEEK, {
    x: G.weekX,
    y: G.dateY,
    week_en: WEEK,
    week_tc: WEEK,
    week_sc: WEEK,
    show_level: level
  })
  hmUI.createWidget(hmUI.widget.IMG_DATE, {
    day_startX: G.dayX,
    day_startY: G.dateY,
    day_en_array: DAY,
    day_sc_array: DAY,
    day_tc_array: DAY,
    day_zero: 1,
    day_space: 0,
    day_align: hmUI.align.LEFT,
    day_follow: 0,
    day_is_character: false,
    month_startX: G.monthX,
    month_startY: G.dateY,
    month_en_array: MONTH,
    month_sc_array: MONTH,
    month_tc_array: MONTH,
    month_is_character: true,
    month_follow: 0,
    show_level: level
  })
}

function time(hours, minutes, level) {
  hmUI.createWidget(hmUI.widget.IMG_TIME, {
    hour_zero: 1,
    hour_startX: G.timeX,
    hour_startY: G.hourY,
    hour_array: hours,
    hour_space: 0,
    hour_align: hmUI.align.LEFT,
    minute_zero: 1,
    minute_startX: G.timeX,
    minute_startY: G.minY,
    minute_array: minutes,
    minute_space: 0,
    minute_align: hmUI.align.LEFT,
    minute_follow: 0,
    show_level: level
  })
}

function stat(col, icon, type, extra) {
  const cx = G.cols[col]
  hmUI.createWidget(hmUI.widget.IMG, {
    x: cx - 5,
    y: G.iconY,
    src: icon,
    show_level: hmUI.show_level.ONLY_NORMAL
  })
  hmUI.createWidget(hmUI.widget.TEXT_IMG, {
    x: cx - G.colW / 2,
    y: G.numY,
    w: G.colW,
    type,
    font_array: SMALL,
    h_space: 0,
    align_h: hmUI.align.CENTER_H,
    show_level: hmUI.show_level.ONLY_NORMAL,
    ...extra
  })
}

WatchFace({
  build() {
    const NORMAL = hmUI.show_level.ONLY_NORMAL
    const AOD_LEVEL = hmUI.show_level.ONAL_AOD

    // ---- normal
    date(NORMAL)
    time(HOUR, MIN, NORMAL)

    // steps goal: hairline under the time
    hmUI.createWidget(hmUI.widget.IMG_LEVEL, {
      x: G.goalX,
      y: G.goalY,
      image_array: GOAL,
      image_length: GOAL.length,
      type: hmUI.data_type.STEP,
      show_level: NORMAL
    })

    stat(0, 'ic_steps.png', hmUI.data_type.STEP, {})
    stat(1, 'ic_heart.png', hmUI.data_type.HEART, { invalid_image: 'small/x.png' })
    stat(2, 'ic_batt.png', hmUI.data_type.BATTERY, {
      unit_sc: 'small/pct.png',
      unit_tc: 'small/pct.png',
      unit_en: 'small/pct.png'
    })

    // ---- always-on: outlined time and the date
    date(AOD_LEVEL)
    time(AOD, AOD, AOD_LEVEL)
  }
})
