// Formatting helpers for Rumo.

/** "80 m", "1,2 km". */
export function dist(m) {
  if (m == null || m < 0) return "";
  if (m < 1000) return Math.round(m / 10) * 10 + " m";
  return (m / 1000).toFixed(1).replace(".", ",") + " km";
}

/** "4 min", "1 h 05". */
export function mins(s) {
  if (!s || s < 0) return "";
  const m = Math.max(1, Math.round(s / 60));
  if (m < 60) return m + " min";
  const h = Math.floor(m / 60);
  const r = m % 60;
  return h + " h " + (r < 10 ? "0" : "") + r;
}

// OsmAnd TurnType ids -> arrow image and words.
const TURNS = {
  1: ["straight", "Siga em frente"],
  2: ["left", "Vire à esquerda"],
  3: ["slight_left", "Levemente à esquerda"],
  4: ["sharp_left", "Curva fechada à esquerda"],
  5: ["right", "Vire à direita"],
  6: ["slight_right", "Levemente à direita"],
  7: ["sharp_right", "Curva fechada à direita"],
  8: ["keep_left", "Mantenha a esquerda"],
  9: ["keep_right", "Mantenha a direita"],
  10: ["uturn_left", "Faça o retorno"],
  11: ["uturn_right", "Faça o retorno"],
  12: ["straight", "Fora da rota"],
  13: ["roundabout", "Rotatória"],
  14: ["roundabout", "Rotatória"],
};

export function turnInfo(t) {
  const e = TURNS[t.type] || TURNS[1];
  let words = e[1];
  if ((t.type === 13 || t.type === 14) && t.exit) words = "Rotatória: " + t.exit + "ª saída";
  return { img: "turn/" + e[0] + ".png", words };
}

// Travel modes (OsmAnd profile keys). warn: first buzz before a turn; now:
// the second buzz, time to turn (direction vibration only); arrived: done.
export const MODES = {
  pedestrian: { label: "A pé", warn: 40, now: 12, arrived: 15 },
  bicycle: { label: "Bike", warn: 90, now: 25, arrived: 20 },
  car: { label: "Carro", warn: 250, now: 60, arrived: 40 },
};
export const MODE_KEYS = ["pedestrian", "bicycle", "car"];

export function modeOf(key) {
  return MODES[key] || MODES.pedestrian;
}

/**
 * Buzzes for a turn when vibrating the direction: 1 left, 2 right, 3 U-turn,
 * 4 roundabout, 0 for straight on / off route. Same table as the Elo app's
 * legend (MainActivity VIBE_LEGEND).
 */
export function turnBuzzes(type) {
  if (type === 2 || type === 3 || type === 4 || type === 8) return 1;
  if (type === 5 || type === 6 || type === 7 || type === 9) return 2;
  if (type === 10 || type === 11) return 3;
  if (type === 13 || type === 14) return 4;
  return 0;
}
