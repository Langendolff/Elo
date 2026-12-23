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
