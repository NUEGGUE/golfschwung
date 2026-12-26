// Macht aus den rohen Körperpunkten eine saubere Bewegung:
// Ausreißer und Links/Rechts-Tausch beheben, glätten, Schwungphasen finden,
// Perspektive und Händigkeit erkennen, 3D-Figur in ein festes Raumkoordinatensystem stellen.

import { findBall } from './ball.js';
import { findPutt } from './putt.js';
import { turnOfClub } from './swing.js';

export const J = {
  nose: 0, lEar: 7, rEar: 8, lSh: 11, rSh: 12, lEl: 13, rEl: 14, lWr: 15, rWr: 16,
  lHand: 19, rHand: 20, lHip: 23, rHip: 24, lKn: 25, rKn: 26, lAn: 27, rAn: 28,
  lHeel: 29, rHeel: 30, lToe: 31, rToe: 32,
};
const PAIRS = [[1, 4], [2, 5], [3, 6], [7, 8], [9, 10], [11, 12], [13, 14], [15, 16], [17, 18],
  [19, 20], [21, 22], [23, 24], [25, 26], [27, 28], [29, 30], [31, 32]];

export const deg = (r) => (r * 180) / Math.PI;
export const rad = (d) => (d * Math.PI) / 180;
export const sub = (a, b) => a.map((v, i) => v - b[i]);
export const add = (a, b) => a.map((v, i) => v + b[i]);
export const mul = (a, s) => a.map((v) => v * s);
export const mid = (a, b) => a.map((v, i) => (v + b[i]) / 2);
export const len = (a) => Math.hypot(...a);
export const dist = (a, b) => len(sub(a, b));
export const dot = (a, b) => a.reduce((s, v, i) => s + v * b[i], 0);
export const unit = (a) => { const l = len(a) || 1; return a.map((v) => v / l); };
export const angleAt = (a, b, c) => {
  const u = unit(sub(a, b)), v = unit(sub(c, b));
  return deg(Math.acos(Math.max(-1, Math.min(1, dot(u, v)))));
};
export const clone = (w) => w.map((p) => p.slice());

// Zwei-Knochen-Kette: Anfang und Ende stehen fest, das mittlere Gelenk wird passend gesetzt.
export function solveJoint(a, oldMid, b, l1, l2) {
  const ab = sub(b, a), d = Math.min(len(ab), (l1 + l2) * 0.999), dir = unit(ab);
  const along = (l1 * l1 - l2 * l2 + d * d) / (2 * d);
  const h = Math.sqrt(Math.max(0, l1 * l1 - along * along));
  let bend = sub(oldMid, a);
  bend = sub(bend, mul(dir, dot(bend, dir)));
  bend = len(bend) < 1e-4 ? [0, -1, 0] : unit(bend);
  return add(add(a, mul(dir, along)), mul(bend, h));
}
export function reachArm(w, side, wrist) {
  const out = clone(w), s = J[side + 'Sh'], e = J[side + 'El'], h = J[side + 'Wr'], f = J[side + 'Hand'];
  const l1 = dist(w[s], w[e]), l2 = dist(w[e], w[h]), v = sub(wrist, w[s]);
  const target = len(v) > (l1 + l2) * 0.999 ? add(w[s], mul(unit(v), (l1 + l2) * 0.999)) : wrist;
  out[e] = solveJoint(w[s], w[e], target, l1, l2);
  out[h] = target;
  out[f] = add(target, sub(w[f], w[h]));
  return out;
}
const median = (xs) => { const s = [...xs].sort((a, b) => a - b); return s[Math.floor(s.length / 2)]; };
const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;

export class SwingError extends Error {}
const LEAVE = 0.1; // so lange braucht der Schlägerkopf, bis er aus dem Umkreis des Balls heraus ist

function swapSides(arr) {
  const out = arr.slice();
  for (const [a, b] of PAIRS) { out[a] = arr[b]; out[b] = arr[a]; }
  return out;
}

function repairSwaps(frames) {
  const torso = [11, 12, 23, 24];
  const cost = (a, b) => torso.reduce((s, k) => s + dist(a[k], b[k]), 0);
  for (let i = 1; i < frames.length; i++) {
    const prev = frames[i - 1].w, cur = frames[i].w, sw = swapSides(cur);
    const c = cost(prev, cur);
    if (c > 0.5 && cost(prev, sw) < 0.4 * c) {
      frames[i] = { ...frames[i], w: sw, p: swapSides(frames[i].p) };
    }
  }
}

function catmull(p0, p1, p2, p3, u) {
  const u2 = u * u, u3 = u2 * u;
  return 0.5 * (2 * p1 + (p2 - p0) * u + (2 * p0 - 5 * p1 + 4 * p2 - p3) * u2 + (3 * p1 - p0 - 3 * p2 + p3) * u3);
}

// Auf ein gleichmäßiges Zeitraster bringen und leicht glätten (ohne zeitlichen Versatz).
function resample(frames, key, dims, dt, n, t0) {
  const out = [];
  let k = 0;
  for (let i = 0; i < n; i++) {
    const t = t0 + i * dt;
    while (k < frames.length - 2 && frames[k + 1].t <= t) k++;
    const a = frames[Math.max(0, k - 1)], b = frames[k];
    const c = frames[Math.min(frames.length - 1, k + 1)], d = frames[Math.min(frames.length - 1, k + 2)];
    const u = c.t > b.t ? Math.min(1, Math.max(0, (t - b.t) / (c.t - b.t))) : 0;
    out.push(b[key].map((_, j) => dims.map((q) => catmull(a[key][j][q], b[key][j][q], c[key][j][q], d[key][j][q], u))));
  }
  return out;
}

const FAST = new Set([13, 14, 15, 16, 17, 18, 19, 20, 21, 22]); // Arme und Hände nur wenig glätten

function smooth(series, dt, gap, least = 0) {
  const kernel = (sigma) => {
    const r = Math.ceil((2.5 * sigma) / dt);
    return Array.from({ length: 2 * r + 1 }, (_, i) => Math.exp(-0.5 * (((i - r) * dt) / sigma) ** 2));
  };
  const kFast = kernel(Math.max(gap * 0.5, least * 0.6)), kSlow = kernel(Math.max(gap * 1.1, least));
  return series.map((frame, i) => frame.map((pt, j) => {
    const ker = FAST.has(j) ? kFast : kSlow, r = (ker.length - 1) / 2;
    const acc = pt.map(() => 0);
    let sum = 0;
    for (let m = -r; m <= r; m++) {
      const q = series[Math.min(series.length - 1, Math.max(0, i + m))][j], g = ker[m + r];
      sum += g;
      for (let d = 0; d < acc.length; d++) acc[d] += g * q[d];
    }
    return acc.map((v) => v / sum);
  }));
}

function unwrap(angles) {
  const out = [angles[0]];
  for (let i = 1; i < angles.length; i++) {
    let d = angles[i] - angles[i - 1];
    d -= 360 * Math.round(d / 360);
    out.push(out[i - 1] + d);
  }
  return out;
}

function findPhases(hand, torsoPx, hipY, turn, dt, img) {
  const n = hand.length, y = hand.map((h) => h[1]);
  const speed = hand.map((_, i) => {
    const a = hand[Math.max(0, i - 1)], b = hand[Math.min(n - 1, i + 1)];
    return dist(a, b) / (Math.min(n - 1, i + 1) - Math.max(0, i - 1)) / dt;
  });
  const vy = y.map((_, i) => (y[Math.min(n - 1, i + 1)] - y[Math.max(0, i - 1)]) / (2 * dt));

  // Abschwung: hier fallen die Hände am schnellsten. Davor müssen sie deutlich über der Hüfte gewesen sein.
  // Am Ende müssen sie wieder bei der Hüfte ankommen, sonst ist es nur das Sinken der Hände in der Endposition.
  let best = -1, bestV = 0, high = Infinity;
  for (let i = 0; i < n; i++) {
    high = Math.min(high, y[i]);
    if (high >= hipY[i] - 0.35 * torsoPx || vy[i] <= bestV) continue;
    let low = i;
    while (low < n - 1 && y[low + 1] > y[low]) low++;
    if (y[low] > hipY[low] - 0.25 * torsoPx) { bestV = vy[i]; best = i; }
  }
  if (best < 0 || bestV * 0.25 < 0.15 * torsoPx) {
    throw new SwingError('Ich finde in diesem Ausschnitt keinen vollständigen Golfschwung. Wähle Anfang und Ende so, dass Ansprechen, Rückschwung und Durchschwung ganz zu sehen sind.');
  }
  let impact = best;
  while (impact < n - 1 && y[impact + 1] > y[impact]) impact++;
  let top = best;
  while (top > 0 && (y[top - 1] <= y[top] || y[top] > hipY[top] - 0.35 * torsoPx)) top--;
  // Plateau am höchsten Punkt: absolutes Minimum davor suchen (max. 1,2 × Abstand).
  let lo = top;
  for (let i = top; i >= 0 && y[i] < hipY[i] - 0.2 * torsoPx; i--) if (y[i] < y[lo]) lo = i;
  let transition = lo;
  if (top - lo > 0.35 / dt) {
    // Die Hände bleiben lange oben, etwa in Zeitlupe. Dort sagt ihre Höhe wenig: Es zählt die weiteste Schulterdrehung
    let low = lo;
    while (low > 0 && y[low] < hipY[low]) low--;
    transition = top;
    for (let i = lo; i <= transition; i++) if (Math.abs(turn[i] - turn[low]) > Math.abs(turn[lo] - turn[low])) lo = i;
  }
  // Bei guten Spielern dreht der Körper schon zurück, während die Hände oben warten oder nur ganz langsam sinken.
  // Der Abschwung zählt ab der Stelle, an der die Hände wirklich fallen
  transition = best;
  // Ein kurzer Hänger weiter unten ist noch nicht der höchste Punkt
  while (transition > lo && (vy[transition] > 0.1 * bestV || y[transition] - y[lo] > 0.12 * torsoPx)) transition--;
  // Hände und Schläger kehren nicht im selben Bild um. Der Schläger folgt, wenn die Hände schon fast sinken (an Zeitlupen
  // von Hand nachgezählt). Diese Stelle gilt als höchster Punkt, auch für das Tempo
  const peak = lo;
  top = Math.round(lo + 0.75 * (transition - lo));

  // Schwungbeginn: vom höchsten Punkt zurück, bis die Hände tief und ruhig sind.
  // Einzelne Ausreißer der Erkennung dürfen die Messlatte nicht verschieben, deshalb der mittlere Wert über 0,12 Sekunden.
  const steady = (list) => { const q = Math.max(2, Math.round(0.06 / dt)); return Math.max(...list.map((_, i) => median(list.slice(Math.max(0, i - q), i + q + 1)))); };
  const backMax = steady(speed.slice(0, top + 1));
  let start = top;
  while (start > 0 && !(speed[start] < 0.14 * backMax && y[start] > y[impact] - 0.35 * torsoPx)) start--;

  // Von der Seite gefilmt laufen die Hände anfangs von der Kamera weg und bewegen sich im Bild kaum.
  // Deshalb zählt auch der Beginn der Schulterdrehung.
  const w = Math.max(1, Math.round(0.05 / dt));
  const rate = turn.map((_, i) => Math.abs(turn[Math.min(n - 1, i + w)] - turn[Math.max(0, i - w)]) / (2 * w * dt));
  const rateMax = steady(rate.slice(0, top + 1));
  const lead = start - Math.round(0.25 / dt); // die Schultern gehen den Händen nur wenig voraus
  while (start > Math.max(0, lead) && rate[start] > 0.14 * rateMax) start--;
  // Eine ruhige Stelle mitten im Ausholen ist noch nicht der Beginn: Die Hände müssen dort sein, wo sie davor lagen
  const span = (a, b, d) => median(hand.slice(Math.max(0, start - Math.round(a / dt)), Math.max(1, start - Math.round(b / dt))).map((h) => h[d]));
  if (start > 0.4 / dt) {
    const home = [span(0.6, 0.3, 0), span(0.6, 0.3, 1)], away = (i) => dist(hand[i], home) / torsoPx, last = start - Math.round(0.45 / dt);
    if (away(start) > 0.12) while (start > Math.max(0, last) && away(start) > 0.03) start--;
  }

  // Bis hier gilt schon das erste Regen. Losgegangen ist es erst, wenn Hände und Schultern ihren Platz wirklich verlassen.
  // Von vorne sieht man die Hände sofort weggehen, dort stimmt die erste Stelle schon
  if (Math.abs(Math.sin(turn[start] * Math.PI / 180)) > 0.7) {
    const spot = [0, 1].map((d) => median(hand.slice(Math.max(0, start - Math.round(0.4 / dt)), start + 1).map((h) => h[d]))), yaw = turn[start];
    let a = top, b = top;
    while (b > start && Math.abs(turn[b] - yaw) > 5) b--;
    const seen = (b - start) * dt < 0.5; // sonst ist die Drehung nicht zu gebrauchen, dann zählen nur die Hände
    while (a > start && dist(hand[a], spot) > (seen ? 0.08 : 0.05) * torsoPx) a--;
    const off = Math.round(seen ? (a + b) / 2 : a), late = start + Math.round(0.4 / dt);
    start = Math.max(start, Math.min(off, late));
  }

  // Mancher schwingt nach dem Probeschwung ohne Pause wieder zurück und holt gleich aus. Der Körper dreht sich dann viel weiter
  // als beim Ausholen allein. Losgegangen ist es erst dort, wo die Hände unten am Ball waren
  let rolling = false;
  if (Math.abs(turn[top] - turn[start]) > 135) {
    let low = start;
    for (let i = start; i < top && y[i] > hipY[i] - 0.35 * torsoPx; i++) if (y[i] > y[low]) low = i;
    if (y[low] - y[start] > 0.2 * torsoPx && (top - low) * dt > 0.4) { start = low; rolling = true; }
  }

  const cross = (from, to, level) => {
    const s = Math.sign(to - from);
    for (let i = from; i !== to; i += s) if ((y[i] - level(i)) * (y[i + s] - level(i + s)) <= 0) return i;
    return Math.round((from + to) / 2);
  };
  const hipLevel = (i) => hipY[i];
  // Fertig ist der Schwung dort, wo die Hände oben am ruhigsten stehen. Danach nimmt man den Schläger wieder herunter
  let finish = n - 1;
  const hold = Math.max(2, Math.round(0.2 / dt)), rest = [];
  let highest = Infinity;
  for (let i = impact; i < Math.min(n - hold, impact + Math.round(1.5 / dt)); i++) {
    // Sind die Hände schon wieder deutlich gesunken, ist die Endposition vorbei
    highest = Math.min(highest, y[i]);
    if (i < impact + 0.3 / dt || y[i] > highest + 0.4 * torsoPx) continue;
    let far = 0;
    for (let k = i; k <= i + hold; k++) { far = Math.max(far, dist(hand[k], hand[i])); if (y[k] > hipY[k] - 0.3 * torsoPx) far = Infinity; }
    if (far < 0.35 * torsoPx) rest.push([i, far / torsoPx]);
  }
  if (rest.length) {
    const quiet = Math.min(...rest.map((q) => q[1]));
    finish = rest.find((q) => q[1] <= 1.1 * quiet + 0.006)[0];
    // Standen die Hände vorher schon still und deutlich höher, war das die Endposition. Danach hat man den Schläger nur noch sinken lassen
    const above = (i) => ((img[i][11][1] + img[i][12][1]) / 2 - y[i]) / torsoPx, first = above(finish) < 0 && rest.find(([i, far]) => i < finish && far <= 0.13 && above(i) > 0 && above(i) - above(finish) > 0.18);
    if (first) finish = first[0];
  } else if (n * dt > impact * dt + 1) {
    // Hinter dem Kopf sind die Hände nur geraten und zittern. Dann zählt, wann der Rumpf zur Ruhe kommt, solange die Hände oben bleiben
    const w = Math.max(1, Math.round(0.1 / dt)), body = (i) => { const p = img[i]; return [(p[11][0] + p[12][0] + p[23][0] + p[24][0]) / 4, (p[11][1] + p[12][1] + p[23][1] + p[24][1]) / 4]; };
    const move = (i) => dist(body(Math.min(n - 1, i + w)), body(Math.max(0, i - w))) / torsoPx / (2 * w * dt);
    for (let i = Math.round(impact + 0.5 / dt); i < Math.min(n - hold - w, impact + Math.round(1.5 / dt)); i++) {
      if (median(y.slice(i, i + hold + 1)) > hipY[i] - 0.5 * torsoPx) break;
      let far = 0; for (let k = i; k <= i + hold; k++) far = Math.max(far, move(k));
      if (far < 0.25) { finish = i; break; }
    }
  }
  // Die Hände stehen oft schon, während Körper und Schläger noch auslaufen. Fertig ist es erst, wenn auch die Schultern ruhen
  if (finish < n - 1) {
    const w = Math.max(1, Math.round(0.05 / dt)), span = Math.max(1, Math.round(0.15 / dt)), base = median(y.slice(Math.max(impact, finish - w), finish + w + 1));
    const move = (i) => { const a = img[Math.max(0, i - w)], b = img[Math.min(n - 1, i + w)]; return Math.max(...[11, 12].map((j) => Math.hypot(b[j][0] - a[j][0], b[j][1] - a[j][1]))) / torsoPx / (2 * w * dt); };
    const calm = (i) => { let s = 0; for (let k = i; k < i + span; k++) s += move(k); return s / span < 0.4; };
    for (let i = finish, last = Math.min(n - span - w, finish + Math.round(0.35 / dt)); i < last; i++) {
      if (median(y.slice(Math.max(0, i - span), i + span + 1)) > base + 0.4 * torsoPx) break; // die Hände sinken schon wieder
      if (calm(i)) { finish = i; break; }
    }
  }
  return {
    start, top, high: peak, transition, impact, finish, rolling,
    back: cross(start, top, hipLevel), down: cross(top, impact, hipLevel),
    through: impact < finish ? cross(impact, finish, hipLevel) : impact, speed,
    finishSeen: finish < n - 1 || y[n - 1] < hipY[n - 1] - 0.3 * torsoPx,
  };
}

// Knochenlängen konstant halten, damit die Figur nicht "atmet".
const BONES = [[23, 25], [25, 27], [24, 26], [26, 28], [27, 29], [27, 31], [28, 30], [28, 32],
  [11, 13], [13, 15], [12, 14], [14, 16], [15, 19], [16, 20]];

// Bei dunkler Kleidung sieht die Erkennung die Drehung oft gar nicht, obwohl die Hände über den Schultern sind. Die Figur
// stünde dann frontal und käme mit den Armen nicht hinauf. Nur für die Figur gilt in dem Fall eine übliche Drehung;
// beurteilt wird sie nicht (siehe turnLost in checks.js).
function withTurn(world, ph, s, lead, trail, high, dt) {
  const ends = [['Sh', 85], ['Hip', 40]].map(([k, full]) => [J[lead + k], J[trail + k], full]);
  // 0° beim Ansprechen, 90°, wenn die vordere Schulter zum Ball zeigt
  const turn = (w, a, b) => deg(Math.atan2(w[a][2] - w[b][2], s * (w[a][0] - w[b][0])));
  if (!high(ph.top) || turn(world[ph.top], ends[0][0], ends[0][1]) > 60) return world;
  const ease = (u) => { const v = Math.min(1, Math.max(0, u)); return v * v * (3 - 2 * v); }, soft = Math.max(1, Math.round(0.05 / dt));
  const from = ends.map(([a, b]) => median(world.slice(Math.max(0, ph.start - 3), ph.start + 1).map((w) => turn(w, a, b)))), to = ends.map(([a, b]) => turn(world[ph.impact], a, b));
  return world.map((w, i) => {
    if (i <= ph.start || i >= ph.impact) return w;
    const out = w.slice(), part = Math.min(1, (i - ph.start) / soft, (ph.impact - i) / soft);
    ends.forEach(([a, b, full], k) => {
      const goal = i <= ph.top ? from[k] + (full - from[k]) * ease((i - ph.start) / (ph.top - ph.start)) : i <= ph.transition ? full : full + (Math.max(-45, Math.min(20, to[k])) - full) * ease((i - ph.transition) / (ph.impact - ph.transition));
      const now = turn(w, a, b), d = -s * rad((goal - now) * part), o = mid(w[a], w[b]), c = Math.cos(d), q = Math.sin(d);
      for (const j of [a, b]) { const [x, y, z] = sub(w[j], o); out[j] = add(o, [x * c + z * q, y, z * c - x * q]); }
    });
    return out;
  });
}

function fixBones(world) {
  const L = BONES.map(([a, b]) => median(world.map((w) => dist(w[a], w[b]))));
  // Linke und rechte Seite gleich lang machen.
  const sym = [[0, 2], [1, 3], [4, 6], [5, 7], [8, 10], [9, 11], [12, 13]];
  for (const [a, b] of sym) L[a] = L[b] = (L[a] + L[b]) / 2;
  return world.map((w) => {
    const out = w.map((p) => p.slice());
    BONES.forEach(([a, b], i) => { out[b] = add(out[a], mul(unit(sub(w[b], w[a])), L[i])); });
    return out;
  });
}

// Bewegt sich die Kamera, wandern auch die Füße durchs Bild, obwohl sie am Boden stehen. Maßgeblich ist der Fuß,
// der sich weniger bewegt, denn einer hebt im Schwung die Ferse. Bis 1 cm gilt als Messrauschen.
function cameraDrift(img, from, to, pxPerM, dt) {
  const feet = img.map((p) => [[27, 29, 31], [28, 30, 32]].map((ids) => [0, 1].map((d) => mean(ids.map((k) => p[k][d])))));
  const rest = [0, 1].map((f) => [0, 1].map((d) => mean(feet.slice(from, to + 1).map((q) => q[f][d]))));
  const moved = feet.map((q) => { const [a, b] = [0, 1].map((f) => sub(q[f], rest[f])); return len(a) <= len(b) ? a : b; });
  const r = Math.ceil(0.25 / dt), g = Array.from({ length: 2 * r + 1 }, (_, i) => Math.exp(-0.5 * (((i - r) * dt) / 0.1) ** 2)), sum = g.reduce((a, b) => a + b, 0);
  return moved.map((_, i) => {
    const v = [0, 1].map((d) => g.reduce((s, q, k) => s + q * moved[Math.min(moved.length - 1, Math.max(0, i + k - r))][d], 0) / sum);
    return mul(v, Math.max(0, 1 - (0.01 * pxPerM) / (len(v) || 1)));
  });
}

// Der Ball liegt bis zum Treffen still. Verschiebt er sich im Bild anders als die Füße, hat der Spieler die Füße versetzt, und die
// Bewegung des Balls ist die der Kamera. lie: [Zeit, x, y], feet: Bewegung laut Füßen, sie gilt bei kleinen Unterschieden und ohne Ball
function ballDrift(lie, feet, from, to, hit, pxPerM, dt, t0) {
  const last = hit - 0.06 / dt, all = lie.map(([t, x, y]) => [(t - t0) / dt, [x, y]]).filter(([i]) => i >= from - 0.1 / dt && i <= last), rest = all.filter(([i]) => i <= to + 0.05 / dt);
  if (rest.length < 2 || all.length < 6 || [...all, [last]].some(([i], k, l) => k && i - l[k - 1][0] > 0.2 / dt)) return feet;
  const zero = [0, 1].map((d) => median(rest.map((q) => q[1][d])));
  const seen = all.map(([i], k) => { const near = all.slice(Math.max(0, k - 2), k + 3); return [i, [0, 1].map((d) => median(near.map((q) => q[1][d])) - zero[d])]; });
  const foot = (i) => feet[Math.min(feet.length - 1, Math.max(0, Math.round(i)))];
  const apart = seen.filter(([i]) => i > to).map(([i, v]) => len(sub(v, foot(i)))).sort((p, q) => p - q);
  if (!(apart[Math.floor(0.8 * apart.length)] > 0.04 * pxPerM)) return feet;
  const raws = feet.map((f, i) => {
    const k = seen.findIndex(([j]) => j >= i);
    if (k === 0) return f;
    if (k < 0) { const [j, v] = seen.at(-1); return add(v, sub(f, foot(j))); }
    const [i0, v0] = seen[k - 1], [i1, v1] = seen[k], u = (i - i0) / (i1 - i0 || 1);
    return add(mul(v0, 1 - u), mul(v1, u));
  });
  const r = Math.ceil(0.15 / dt), g = Array.from({ length: 2 * r + 1 }, (_, i) => Math.exp(-0.5 * (((i - r) * dt) / 0.06) ** 2)), sum = g.reduce((p, q) => p + q, 0);
  return raws.map((_, i) => {
    const v = [0, 1].map((d) => g.reduce((s, q, k) => s + q * raws[Math.min(raws.length - 1, Math.max(0, i + k - r))][d], 0) / sum);
    return mul(v, Math.max(0, 1 - (0.01 * pxPerM) / (len(v) || 1)));
  });
}

// Zeitlupe herausrechnen: Alle Zeiten zählen danach in echten Sekunden
export function realTime(raw, slow) {
  if (slow === 1) return raw;
  const f = (t) => t / slow, real = (b) => ({ ...b, gap: f(b.gap), end: f(b.end), times: b.times?.map(f), list: b.list.map((q) => ({ ...q, on: q.on.map(([s, e, x, y]) => [f(s), f(e), x, y]) })) });
  return { ...raw, ...(raw.ballAt == null ? {} : { ballAt: f(raw.ballAt) }), ...(raw.forced ? { forced: Object.fromEntries(Object.entries(raw.forced).map(([k, t]) => [k, f(t)])) } : {}), frames: raw.frames.map((q) => ({ ...q, t: f(q.t) })), ...(raw.balls ? { balls: real(raw.balls) } : {}), ...(raw.shade ? { shade: real(raw.shade) } : {}) };
}

// Wie stark ist das Video verlangsamt? Ausholen dauert in echt etwa 1 s, der Abschwung etwa 0,3 s. Passt eine andere
// Zeitlupe deutlich besser zu beiden Zeiten als die erste Schätzung, gilt sie.
export function fitSlow(raw, guess, opts = {}) {
  const f = fitRough(raw, guess, opts);
  // Vom sichtbaren Umkehren des Schlägers bis zum Ball vergehen in echt höchstens etwa 0,5 s, auch bei Kindern und Anfängern
  if (f === 1) try {
    const m = buildMotion(realTime(raw, 1), opts);
    return m.ph.turned && (m.ph.impact - m.ph.top) * m.dt > 0.7 ? 2 : f;
  } catch (e) { if (e instanceof SwingError) return f; throw e; }
  if (f !== 4) return f;
  // Vierfach und immer noch sehr langsam: Handys filmen auch achtfach. Kaum jemand braucht vom Beginn bis zum Treffen über 1,6 s
  try {
    const m = motionOf(realTime(raw, f), opts), all = (m.ph.impact - m.ph.start) * m.dt, down = (m.ph.impact - m.ph.top) * m.dt;
    return all > 1.6 && down > 0.45 ? 8 : f;
  } catch (e) { if (e instanceof SwingError) return f; throw e; }
}
function fitRough(raw, guess, opts) {
  try {
    // Abstand jeder Zeitlupe zu den üblichen Zeiten, gemessen mit der Annahme g
    const under = (g) => { const m = motionOf(realTime(raw, g), opts), back = (m.ph.transition - m.ph.start) * m.dt * g, down = (m.ph.impact - m.ph.transition) * m.dt * g; return (s) => Math.abs(Math.log2(down / s / 0.32)) + Math.abs(Math.log2(back / s)); };
    const off = under(guess);
    const best = [1, 2, 4, 8].sort((a, b) => off(a) - off(b))[0];
    const gain = off(guess) - off(best);
    if (gain < 0.25) return guess;
    const again = under(best); // hält das auch, wenn man mit der neuen Zeitlupe nachmisst?
    return again(guess) - again(best) > 0.3 && gain + again(guess) - again(best) > 0.85 ? best : guess;
  } catch (e) { if (e instanceof SwingError) return guess; throw e; }
}

// Erst nur aus der Bewegung, dann noch einmal mit dem, was am Ball zu sehen ist: genauer Treffmoment und Schwungbeginn
export function buildMotion(raw, opts = {}) {
  // ballAt: Bei der Suche nach dem Putt war schon zu sehen, wann der Ball verschwindet
  if (opts.kind === 'putt' && opts.ballAt == null && raw.ballAt != null) opts = { ...opts, ballAt: raw.ballAt };
  const m = motionOf(raw, opts);
  let ball = raw.balls?.list.length ? findBall(m, raw.balls) : null;
  // Kein Ball oder nur ein schwacher Fleck: Liegt er im Schatten? Hier zählt nur ein deutlicher Fleck, der genau beim Treffen verschwindet
  const weak = !ball || ball.state === 'none' ? 0 : ball.state === 'hit' ? ball.gone[0].top : Infinity;
  if (m.kind !== 'putt' && raw.shade && weak < 60) { const b = findBall(m, raw.shade); if (b?.state === 'hit' && b.gone[0].top >= Math.max(60, 1.5 * weak)) ball = { ...b, begin: ball?.begin }; }
  // Kehrt der Schläger oben sichtbar um, ist das der höchste Punkt. Sonst bleibt die Schätzung aus den Händen
  const turn = m.kind === 'putt' || Number.isFinite(opts.top) ? null : turnOfClub(m, raw);
  if (opts.ballAt != null && !(ball?.state === 'hit' && Math.abs(ball.t - opts.ballAt) < 0.05)) ball = { state: 'hit', t: opts.ballAt };
  if (!ball && turn == null) return m;
  // Nur von vorne: Von der Seite liegt der Ball einen Meter neben den Füßen. Geht die Kamera etwas vor oder zurück, verschiebt er sich anders als der Spieler
  const own = m.kind !== 'putt' && m.view !== 'side' && ball && ball.state !== 'none' ? (ball.state === 'hit' ? ball.gone?.[0] : ball.rest?.[0] ?? ball.gone?.[0])?.q : null, times = (raw.balls?.list.includes(own) ? raw.balls : raw.shade)?.times;
  const lie = own?.way && times ? own.way.map((p, k) => p && [times[2 * k], p[0] * raw.width, p[1] * raw.height]).filter(Boolean) : null;
  const seen = { lie, hit: Number.isFinite(opts.hit) ? null : ball?.t, begin: ball?.begin, turn };
  let out = m;
  if (seen.hit != null || seen.begin != null || turn != null || lie) try { out = motionOf(raw, { ...opts, seen }); } catch (e) { if (!(e instanceof SwingError)) throw e; }
  if (ball) out.ball = { state: ball.state, t: ball.t, begin: ball.begin };
  return out;
}

function motionOf(raw, opts) {
  const good = raw.frames.filter((f) => f.p);
  if (good.length < 12 || good.length < raw.frames.length * 0.5) {
    throw new SwingError('Die Person ist in zu vielen Bildern nicht erkennbar. Hilfreich sind ein ruhiges Stativ, gutes Licht und der ganze Körper im Bild.');
  }
  const frames = good.map((f) => ({ t: f.t, s: f.s, e: f.e, w: f.w, p: f.p.map((q) => [q[0] * raw.width, q[1] * raw.height, q[2]]) }));
  repairSwaps(frames);

  const first = frames[0].t, dt = Math.max(1 / 60, (frames.at(-1).t - first) / 900);
  // Von Hand gesetzter Treffmoment: Das Zeitraster liegt dann genau auf diesem Bild, sonst rückt er um bis zu ein halbes Messbild weg
  const t0 = Number.isFinite(opts.hit) && opts.hit > first ? first + ((opts.hit - first) % dt) : first, span = frames.at(-1).t - t0, n = Math.floor(span / dt + 1e-6) + 1;
  const gap = median(frames.slice(1).map((f, i) => f.t - frames[i].t));
  // Ein Putt ist langsam und klein: stärker glätten, damit die Messung nicht im Zittern der Erkennung untergeht
  const putt = opts.kind === 'putt', calm = putt ? 0.06 : 0;
  const img = smooth(resample(frames, 'p', [0, 1, 2], dt, n, t0), dt, gap, calm);
  const cam = smooth(resample(frames, 'w', [0, 1, 2], dt, n, t0), dt, gap, calm);

  const hip2 = img.map((p) => mid(p[23], p[24])), sh2 = img.map((p) => mid(p[11], p[12]));
  const hand2 = img.map((p) => mid(p[15], p[16]).slice(0, 2));
  // Bildpunkte pro Meter, geschätzt über den Oberkörper.
  // Beim Putt ist er stark vorgebeugt und dadurch verkürzt: dort über die Höhe von den Schultern bis zu den Knöcheln
  const tall = (p) => (p[27][1] + p[28][1] - p[11][1] - p[12][1]) / 2;
  const pxPerM = putt ? median(img.map((p, i) => tall(p) / Math.max(0.3, tall(cam[i])))) : median(img.map((_, i) => {
    const a = mid(cam[i][11], cam[i][12]), b = mid(cam[i][23], cam[i][24]);
    return Math.hypot(sh2[i][0] - hip2[i][0], sh2[i][1] - hip2[i][1]) / Math.hypot(a[0] - b[0], a[1] - b[1]);
  }));
  const torsoPx = median(sh2.map((s, i) => Math.hypot(s[0] - hip2[i][0], s[1] - hip2[i][1])));
  const yaw = (a, b) => unwrap(cam.map((w) => deg(Math.atan2(w[a][2] - w[b][2], w[a][0] - w[b][0]))));
  const shYaw = yaw(11, 12), hipRaw = yaw(23, 24);
  // Von hinten liegen beide Winkel um ±180°: auf denselben Umlauf bringen, sonst hebt sich ihr Mittel auf
  const lap = 360 * Math.round(median(shYaw.map((a, i) => a - hipRaw[i])) / 360), hipYaw = hipRaw.map((a) => a + lap);
  const norm = (a) => a - 360 * Math.round(a / 360);
  let ph, stroke = null, line = null;
  if (putt) {
    const y = Math.abs(median(shYaw.map((a, i) => norm((a + hipYaw[i]) / 2))));
    const side = opts.view && opts.view !== 'auto' ? opts.view === 'side' : y >= 45 && y <= 135;
    // Weg des Putters auf einer festen Höhe unter den Händen, wo der Schaft zu erkennen war
    const seen = frames.filter((f) => f.s && f.s[3] > 0.45), row = seen.length ? median(seen.map((f) => f.s[1])) * raw.height : 0;
    // Lage des Schafts für alle Bilder: Bildpunkt auf der Linie und ihre Steigung
    if (seen.length > 0.6 * frames.length) line = resample(seen.map((f) => ({ t: f.t, s: [[f.s[0] * raw.width + (row - f.s[1] * raw.height) * f.s[2], row, f.s[2]]] })), 's', [0, 1, 2], dt, n, t0).map((q) => q[0]);
    const lively = frames.filter((f) => f.e >= 0), stir = side && lively.length > 0.8 * frames.length ? resample(lively.map((f) => ({ t: f.t, s: [[f.e]] })), 's', [0], dt, n, t0).map((q) => q[0][0]) : null;
    const club = side || seen.length < 0.8 * frames.length ? null : resample(seen.map((f) => ({ t: f.t, s: [[f.s[0] * raw.width + (row - f.s[1] * raw.height) * f.s[2]]] })), 's', [0], dt, n, t0).map((q) => (q[0][0] / pxPerM) * 100);
    stroke = findPutt({ img, cam, pxPerM, torsoPx, dt, side, club, gap, stir, near: Number.isFinite(opts.ballAt) ? Math.round((opts.ballAt - t0) / dt) : null });
    if (raw.forced) { // nur der Ball zeigt, wann getroffen wurde (siehe locate.js)
      const [start, top, impact, finish] = ['begin', 'top', 'hit', 'end'].map((k) => Math.min(n - 1, Math.max(0, Math.round((raw.forced[k] - t0) / dt)))), half = (a, b) => Math.round((a + b) / 2);
      if (start < top - 3 && top < impact - 3 && impact < finish - 3) stroke = { ph: { start, top, transition: top, impact, finish, back: half(start, top), down: half(top, impact), through: half(impact, finish), finishSeen: finish < n - 2 }, stroke: new Array(n).fill(0), backCm: null, through: 1.5, sign: 1, tempo: (top - start) / (impact - top), down: (impact - top) * dt, loose: 9, precise: false, guessed: true };
    }
    if (!stroke) throw new SwingError('Ich finde in diesem Ausschnitt keinen vollständigen Putt. Wähle Anfang und Ende so, dass Ansprechen, Rückschwung und Durchschwung ganz zu sehen sind. Am besten klappt es von vorne gefilmt, mit dem ganzen Körper im Bild.');
    ph = stroke.ph;
    // Von der Seite ist der Beginn schwer zu sehen und liegt manchmal weit zu früh. Dreht sich der Schaft erst viel später aus seiner
    // Ruhelage, gilt diese Stelle
    if (side && line && !raw.forced && !opts.rough) {
      const w = Math.round(0.08 / dt), tilt = line.map((_, i) => median(line.slice(Math.max(0, i - w), i + w + 1).map((q) => q[2]))), rest = tilt.slice(Math.max(0, ph.top - Math.round(1.6 / dt)), Math.max(0, ph.top - Math.round(0.75 / dt)));
      if (rest.length > 0.2 / dt) {
        const base = median(rest), off = (i) => Math.abs(tilt[i] - base), loose = median(rest.map((v) => Math.abs(v - base))), far = Math.max(0.012, 4 * loose);
        let i = ph.top;
        while (i > 0 && !(off(i) < far && off(i - 1) < far)) i--;
        const from = i - Math.round(0.05 / dt);
        if (loose < 0.004 && off(ph.top) > 1.5 * far && (from - ph.start) * dt > 0.4 && (ph.top - from) * dt > 0.15) { ph = { ...ph, start: from, back: Math.round((from + ph.top) / 2) }; stroke = { ...stroke, ph, tempo: (ph.top - from) / (ph.impact - ph.top) }; }
      }
    }
  } else ph = findPhases(hand2, torsoPx, hip2.map((h) => h[1]), shYaw, dt, img);

  if (!putt && ph.start < 3 && hand2[ph.start][1] < hip2[ph.start][1] - 0.25 * torsoPx) throw new SwingError('Der Anfang des Schwungs fehlt: Die Hände sind schon oben, wenn der Ausschnitt beginnt. Lass das Video beginnen, wenn du noch ruhig am Ball stehst. Ohne diese Haltung lassen sich Drehung, Aufrichten und Tempo nicht messen.');
  const before = () => Math.max(0, ph.start - Math.round((putt ? 0.3 : 0.12) / dt));
  const pan = () => { const feet = cameraDrift(img, before(), ph.start, pxPerM, dt); return opts.seen?.lie ? ballDrift(opts.seen.lie, feet, before(), ph.start, ph.impact, pxPerM, dt, t0) : feet; };
  let drift = pan();
  if (!putt && drift.slice(ph.start, ph.finish).some((d) => len(d) > 0.03 * pxPerM)) {
    // Die Kamera hat sich bewegt: Phasen noch einmal ohne diese Bewegung suchen
    ph = findPhases(hand2.map((h, i) => sub(h, drift[i])), torsoPx, hip2.map((h, i) => h[1] - drift[i][1]), shYaw, dt, img.map((p, i) => p.map((q) => [q[0] - drift[i][0], q[1] - drift[i][1]])));
    drift = pan();
  }
  // Schwungbeginn am Ball gesehen: Der Schlägerkopf ist dann schon gut eine Handbreit unterwegs
  if (opts.seen?.begin != null && !Number.isFinite(opts.begin)) {
    // Am Ball bewegt sich beim Ansprechen auch etwas: Viel früher als Hände und Schultern beginnt der Schwung nie
    const i = Math.max(Math.round((opts.seen.begin - LEAVE - t0) / dt), putt ? 0 : ph.start - Math.round(0.08 / dt));
    // Von vorne läuft der Schläger beim Ausholen noch lange am Ball vorbei: Dort zieht das den Beginn nur vor, später wird er nie (suvi 2 und 4)
    const late = !putt && i > ph.start && Math.abs(Math.sin(rad(shYaw[ph.start]))) < 0.7;
    if (i > 2 && !late && Math.abs(i - ph.start) * dt < 0.6 && (ph.top - i) * dt > (putt ? 0.25 : 0.4)) {
      ph = { ...ph, start: i, back: Math.max(i + 1, ph.back) };
      if (putt) stroke = { ...stroke, ph, tempo: (ph.top - i) / (ph.impact - ph.top) };
    }
  }
  if (opts.seen?.turn != null) {
    const i = Math.round((opts.seen.turn - t0) / dt);
    if (i > ph.start + 0.3 / dt && i <= ph.transition) ph = { ...ph, turned: true, top: i, high: Math.min(ph.high ?? i, i), back: ph.back < i ? ph.back : Math.round((ph.start + i) / 2) };
    // Die Hände sinken schon ganz langsam, der Schaft senkt sich noch: Oben ist dann dazwischen (Zeitlupe suvi 4, am Bild nachgezählt)
    else if (i > ph.transition && i - ph.transition < 0.5 * (ph.impact - ph.transition)) { const mid = Math.round((ph.transition + i) / 2); ph = { ...ph, turned: true, top: mid, transition: mid, down: Math.max(ph.down, mid + 1) }; }
  }
  // Manche nehmen zuerst nur den Schläger weg, die Hände folgen später. Der Schaft verlässt dann seine Richtung vom Ansprechen,
  // gut eine Zehntelsekunde nachdem es losging. Der Beginn wird dadurch nie später, nur früher
  // Nur nötig, wenn die Drehung des Körpers nicht zu erkennen ist, sonst zeigt sie den Beginn genauer
  if (!putt && !Number.isFinite(opts.begin) && Math.abs(shYaw[ph.top] - shYaw[ph.start]) < 30) {
    const c = good.filter((f) => f.c), T = (f) => (f.t - t0) / dt, still = c.filter((f) => T(f) > ph.start - 1 / dt && T(f) < ph.start - 0.3 / dt);
    if (still.length >= 4) {
      const D = still[0].c.length, sum = still[0].c.map((_, k) => median(still.map((f) => f.c[k]))), k = sum.indexOf(Math.max(...sum)), clear = (f) => Math.max(...[-2, -1, 0, 1, 2].map((d) => f.c[(k + d + D) % D]));
      if (sum[k] > 45) {
        const later = c.filter((f) => T(f) > ph.start - 0.6 / dt && T(f) < ph.top), gone = later.findIndex((_, i) => i + 3 < later.length && later.slice(i, i + 4).every((f) => clear(f) < 0.6 * sum[k]));
        const i = gone > 0 ? Math.round(T(later[gone]) - 0.12 / dt) : Infinity;
        if ((ph.start - i) * dt > 0.12 && i > 2 && Math.abs(Math.sin(shYaw[ph.start] * Math.PI / 180)) > 0.7) ph = { ...ph, start: i };
      }
    }
  }
  // Von vorne und hinten zeigt der Schaft den Beginn am genauesten: Vom Beginn aus zurück, solange er sich noch gleichmäßig dreht
  if (!putt && !Number.isFinite(opts.begin) && Math.abs(Math.sin(rad(shYaw[ph.start]))) < 0.7) {
    const T = (f) => (f.t - t0) / dt, near = good.filter((f) => f.c && T(f) > ph.start - 0.45 / dt && T(f) < ph.start + 0.12 / dt);
    if (near.length >= 8) {
      const D = near[0].c.length, sum = near[0].c.map((_, k) => median(near.slice(0, 5).map((f) => f.c[k])));
      let at = sum.indexOf(Math.max(...sum));
      if (sum[at] > 45) {
        const path = near.map((f) => {
          const v = (q) => f.c[((q % D) + D) % D], b = [-2, -1, 0, 1, 2].map((d) => Math.round(at) + d).sort((x, y) => v(y) - v(x))[0], bow = 2 * v(b) - v(b - 1) - v(b + 1);
          if (v(b) >= 34) at = b + (bow > 0 ? Math.max(-0.5, Math.min(0.5, (v(b + 1) - v(b - 1)) / (2 * bow))) : 0);
          return [T(f), at];
        });
        const way = Math.sign(path.at(-1)[1] - path[0][1]), prior = (j) => path.findLastIndex((q) => q[0] <= path[j][0] - 0.07 / dt);
        let j = path.findLastIndex((q) => q[0] <= ph.start), p = j < 0 ? -1 : prior(j);
        while (p >= 0 && way * (path[j][1] - path[p][1]) >= 0.35) { j--; p = prior(j); }
        const i = p >= 0 ? Math.round(path[j][0]) : Infinity;
        if (i > 2 && i < ph.start) ph = { ...ph, start: i };
      }
    }
  }
  // Nur der höchste Punkt oder der Treffmoment ist von Hand gesetzt: Der Beginn bleibt, wo er war
  if (Number.isFinite(opts.keep) && !Number.isFinite(opts.begin)) { const i = Math.round((opts.keep - t0) / dt); if (i >= 0 && i < (Number.isFinite(opts.top) ? Math.round((opts.top - t0) / dt) : ph.top) - 3) ph = { ...ph, start: i, back: Math.max(i + 1, ph.back) }; }
  // Beginn und höchster Punkt von Hand gesetzt (Zeiten wie in raw)
  const byHand = ['begin', 'top', 'hit'].filter((k) => Number.isFinite(opts[k])), name = putt ? 'Umkehrpunkt' : 'höchsten Punkt', frame = (t) => Math.round((t - t0) / dt), between = (a, b) => Math.round((a + b) / 2);
  if (byHand.length) {
    const at = { begin: byHand.includes('begin') ? frame(opts.begin) : ph.start, top: byHand.includes('top') ? frame(opts.top) : ph.top, hit: byHand.includes('hit') ? frame(opts.hit) : ph.impact };
    if (byHand.includes('top') && !byHand.includes('begin') && at.begin > at.top - 3) throw new SwingError(`Dieses Bild liegt vor dem Beginn der Bewegung oder zu nah daran. Such das Bild, in dem der Schläger ${putt ? 'hinten' : 'oben'} umkehrt. Stimmt der Beginn nicht, setze zuerst ihn.`);
    if (at.begin < 0 || at.begin > at.top - 3) throw new SwingError(`Der Beginn muss vor dem ${name} liegen. Such das Bild, in dem sich der Schläger gerade vom Ball löst, und versuche es noch einmal.`);
    if (at.top > at.hit - 3 && byHand.includes('hit') && !byHand.includes('top')) throw new SwingError(`Dieses Bild liegt vor dem ${name}, den die App gefunden hat. Setze zuerst den ${name} an die richtige Stelle, danach den Treffmoment.`);
    if (at.top > at.hit - 3) throw new SwingError(`Der ${putt ? 'Umkehrpunkt' : 'höchste Punkt'} muss vor dem Treffmoment liegen. Such das Bild, in dem der Schläger umkehrt, und versuche es noch einmal.`);
    const moved = byHand.includes('top');
    ph = { ...ph, start: at.begin, top: at.top, high: moved ? at.top : Math.min(ph.high ?? at.top, at.top), transition: moved ? at.top : Math.min(ph.transition, at.hit - 3), back: ph.back > at.begin && ph.back < at.top ? ph.back : between(at.begin, at.top), down: ph.down > at.top && ph.down < at.hit ? ph.down : between(at.top, at.hit) };
    if (putt) stroke = { ...stroke, ph, down: (at.hit - at.top) * dt, tempo: (at.top - at.begin) / (at.hit - at.top) };
  }
  // Ende der Bewegung von Hand gesetzt
  if (Number.isFinite(opts.end)) {
    const i = Math.round((opts.end - t0) / dt);
    if (i < ph.impact + 3) throw new SwingError(`Das ${putt ? 'Ende' : 'Finish'} muss nach dem Treffmoment liegen. Such das Bild, in dem ${putt ? 'der Putter ausgeschwungen ist' : 'du ausgeschwungen hast'}, und versuche es noch einmal.`);
    ph = { ...ph, finish: Math.min(n - 1, i), finishSeen: true, through: Math.min(ph.through, Math.round((ph.impact + i) / 2)) };
  }
  // Treffmoment von Hand gesetzt (opts.hit, Zeit wie in raw) oder am Ball gesehen
  const hitAt = Number.isFinite(opts.hit) ? opts.hit : opts.seen?.hit != null ? opts.seen.hit + (putt && Math.abs(Math.sin(rad(shYaw[ph.start]))) < 0.7 ? 0.035 : 0) : null; // von vorne verdeckt der Putter den Ball schon kurz vor dem Treffen
  if (hitAt != null) {
    const i = Math.round((hitAt - t0) / dt), half = (a, b) => Math.round((a + b) / 2);
    if (i < ph.transition + 2) throw new SwingError(`Dieses Bild liegt vor dem ${name}, den die App gefunden hat. Setze zuerst den ${name} an die richtige Stelle, danach den Treffmoment.`);
    if (i > ph.finish - 1) throw new SwingError(`Der Treffmoment muss nach dem ${putt ? 'Umkehrpunkt' : 'höchsten Punkt'} und vor dem Ende liegen. Such das Bild, in dem der Schläger am Ball ist, und versuche es noch einmal.`);
    ph = { ...ph, impact: i, down: ph.down < i && !putt ? ph.down : half(ph.transition, i), through: ph.through > i && !putt ? ph.through : half(i, ph.finish) };
    if (putt) stroke = { ...stroke, ph, down: (i - ph.top) * dt, tempo: (ph.top - ph.start) / (i - ph.top) };
  }
  const addr0 = before(), addr1 = ph.start;
  const atAddress = (f) => { const v = []; for (let i = addr0; i <= addr1; i++) v.push(f(i)); return mean(v); };

  const yaw0 = norm((atAddress((i) => shYaw[i]) + atAddress((i) => hipYaw[i])) / 2);

  const abs = Math.abs(yaw0);
  const autoView = abs >= 45 && abs <= 135 ? 'side' : abs < 45 ? 'front' : 'rear';
  const view = opts.view && opts.view !== 'auto' ? opts.view : autoView;
  const ballDir = Math.sign(atAddress((i) => hand2[i][0] - hip2[i][0])) || 1;
  // Beim Putt drehen die Schultern kaum. Dort zeigt die Richtung der Hände im Bild, wo das Ziel liegt.
  // Von der Seite zählt, welche Schulter beim Ausholen sinkt und danach steigt: beim Rechtshänder die linke, egal von
  // welchem Ende gefilmt wird. Ist das nicht zu sehen, zählt, wohin der Ball rollt, sonst seine Lage (Kamera hinter dem Spieler, Blick zum Ziel).
  // Der rollende Ball kommt erst danach: Ein heller Fleck am Schuh sieht manchmal genauso aus (putt3)
  const rock = (i) => { const v = []; for (let k = Math.max(0, i - 3); k <= Math.min(n - 1, i + 3); k++) v.push(img[k][11][1] - img[k][12][1]); return (mean(v) / pxPerM) * 100; };
  const tip = putt ? rock(ph.top) - rock(ph.finish) : 0;
  const turnedRight = !putt ? mean(shYaw.slice(Math.round((ph.start + ph.top) / 2), ph.top + 1)) < atAddress((i) => shYaw[i]) : view === 'side' ? (Math.abs(tip) > 2.5 ? tip > 0 : raw.roll ? (ballDir > 0) !== (raw.roll > 0) : ballDir > 0) : (stroke.sign > 0) === (view === 'front');
  const hand = opts.hand && opts.hand !== 'auto' ? opts.hand : turnedRight ? 'right' : 'left';
  const offAxis = view === 'side' ? Math.abs(abs - 90) : view === 'front' ? abs : 180 - abs;
  const s = hand === 'right' ? 1 : -1; // Ziel liegt in der 3D-Szene bei +X (Rechtshänder) bzw. -X

  // Kamerakoordinaten -> Szene: Y nach oben, Blick zum Ball = +Z, Zielrichtung = s·X
  const ideal = view === 'side' ? 90 * Math.sign(yaw0 || s) : view === 'front' ? 0 : 180;
  // Beim Putt dreht sich der Körper kaum. Zeigen Füße und Oberkörper dieselbe Schräglage, stand die Kamera neben der Puttlinie.
  // Sonst stünde die Figur mit den Füßen schräg zum Ziel, obwohl der Spieler fast gerade steht
  const turnedBy = (a) => norm(a - ideal), feetBy = turnedBy(atAddress((i) => deg(Math.atan2(cam[i][29][2] - cam[i][30][2], cam[i][29][0] - cam[i][30][0]))));
  const beside = putt && view === 'side' && feetBy * turnedBy(yaw0) > 0 && Math.min(Math.abs(feetBy), offAxis) > 15;
  const base = offAxis > 25 || beside ? yaw0 : ideal;
  const c = Math.cos(rad(base)), q = Math.sin(rad(base));
  let world = cam.map((w) => w.map(([x, y, z]) => [x * c + z * q, -y, x * q - z * c]));

  // Neigung der Kamera ausgleichen: beide Knöchel stehen beim Ansprechen auf gleicher Höhe.
  const la = [0, 1, 2].map((d) => atAddress((i) => world[i][27][d]));
  const ra = [0, 1, 2].map((d) => atAddress((i) => world[i][28][d]));
  const roll = Math.atan2(la[1] - ra[1], la[0] - ra[0]);
  if (Math.abs(roll) < rad(14)) {
    const cr = Math.cos(-roll), sr = Math.sin(-roll);
    world = world.map((w) => w.map(([x, y, z]) => [x * cr - y * sr, x * sr + y * cr, z]));
  }
  // Von der Seite gefilmt ist die Neigung zum Ziel reine Tiefenschätzung und oft systematisch schief.
  // Annahme: Beim Ansprechen neigt sich der Oberkörper 5° vom Ziel weg. Der feste Restfehler wird
  // herausgedreht, die Bewegung selbst bleibt unverändert.
  if (view === 'side') {
    const tilt = atAddress((i) => {
      const d = sub(mid(world[i][11], world[i][12]), mid(world[i][23], world[i][24]));
      return Math.atan2(d[0], d[1]);
    });
    const fix = Math.max(-0.5, Math.min(0.5, tilt + s * rad(5))), cf = Math.cos(fix), sf = Math.sin(fix);
    world = world.map((w) => {
      const o = mid(w[23], w[24]);
      return w.map((p, j) => {
        if (j > 22) return p;
        const [x, y, z] = sub(p, o);
        return add(o, [x * cf - y * sf, x * sf + y * cf, z]);
      });
    });
  }
  if (view === 'side') {
    // Ebenso der Abstand zwischen Becken und Fußmitte in Zielrichtung: beim Ansprechen steht man mittig.
    const gapX = atAddress((i) => (world[i][23][0] + world[i][24][0] - world[i][27][0] - world[i][28][0]) / 2);
    world = world.map((w) => w.map((p, j) => (j >= 27 ? p : [p[0] - gapX * (j === 25 || j === 26 ? 0.5 : 1), p[1], p[2]])));
    // Im ganzen Schwung gilt: Das Becken bleibt über den Füßen, und der Oberkörper kippt kaum zum Ziel.
    const A = hand === 'right' ? 27 : 28;
    world = world.map((w) => {
      const over = Math.max(0, s * (mid(w[23], w[24])[0] - w[A][0]) + 0.02);
      const out = w.map((p, j) => (j >= 27 ? p : [p[0] - s * over * (j === 25 || j === 26 ? 0.5 : 1), p[1], p[2]]));
      const o = mid(out[23], out[24]), d = sub(mid(out[11], out[12]), o), t = s * Math.atan2(d[0], d[1]);
      const lim = Math.min(rad(3), Math.max(rad(-26), t)), a = s * (t - lim), ca = Math.cos(a), sa = Math.sin(a);
      return out.map((p, j) => { if (j > 22) return p; const [x, y, z] = sub(p, o); return add(o, [x * ca - y * sa, x * sa + y * ca, z]); });
    });
  }
  world = fixBones(world);
  if (!putt) world = straighten(world, img, hand === 'right' ? 'l' : 'r');

  // Der vordere Fuß bleibt im Schwung stehen: daran wird die Figur am Boden verankert.
  const lead = hand === 'right' ? 'l' : 'r', trail = hand === 'right' ? 'r' : 'l';
  const anchor = J[lead + 'An'];
  const a0 = [0, 1, 2].map((d) => atAddress((i) => world[i][anchor][d]));
  world = world.map((w) => { const o = sub(a0, w[anchor]); return w.map((p) => add(p, o)); });
  const addrW = world.slice(addr0, addr1 + 1);
  const floor = median(addrW.map((w) => Math.min(w[29][1], w[30][1], w[31][1], w[32][1])));
  const centre = [0, 1, 2].map((d) => mean(addrW.map((w) => (w[27][d] + w[28][d]) / 2)));
  world = world.map((w) => w.map(([x, y, z]) => [x - centre[0], y - floor, z - centre[2]]));

  const joints = world; // Grundlage für alle Winkel
  if (!putt) world = withTurn(world, ph, s, lead, trail, (i) => hand2[i][1] < sh2[i][1], dt);

  // Kamera: Abstand in Metern (übliches Handy-Objektiv) und Lage der Hände neben der Bildmitte
  const away = view === 'side' ? [ballDir, 0, 0] : view === 'front' ? [0, 0, -1] : [0, 0, 1], across = view === 'side' ? [0, 0, ballDir] : view === 'front' ? [1, 0, 0] : [-1, 0, 0];
  const persp = (i) => { const h = hand2[Math.min(n - 1, Math.max(0, Math.round(i)))]; return { far: (0.75 * Math.max(raw.width, raw.height)) / pxPerM, at: [(h[0] - raw.width / 2) / pxPerM, (h[1] - raw.height / 2) / pxPerM] }; };
  // Wohin zeigt eine Strecke der Länge len (Richtung d in der Szene) von den Händen aus im Bild? Meter nach rechts und nach unten
  const project = (d, i, len) => {
    const { far, at } = persp(i), k = far / Math.max(0.5 * far, far + len * dot(d, away));
    return [(at[0] + dot(d, across) * len) * k - at[0], (at[1] - d[1] * len) * k - at[1]];
  };
  return {
    turned: Boolean(ph.turned), persp, project, kind: putt ? 'putt' : 'swing', stroke, line, joints, ballDir, base, t0, dt, n, end: t0 + (n - 1) * dt, gap, img, world, guessed: world !== joints, drift, hand2, hip2, sh2, pxPerM, torsoPx,
    byHand: Number.isFinite(opts.hit), autoHand: turnedRight ? 'right' : 'left', shYaw, hipYaw, ph, atAddress, view, autoView, hand, offAxis, lead, trail, s,
    width: raw.width, height: raw.height,
    time: (i) => t0 + i * dt,
    index: (t) => Math.min(n - 1, Math.max(0, (t - t0) / dt)),
  };
}

// Die Tiefe ist nur geschätzt und lässt einen gestreckten Arm oft gebeugt aussehen. Ist er im Bild aber in voller Länge zu
// sehen, liegt er quer zur Kamera, und die Beugung im Bild stimmt. Eine stärkere Beugung kann es dann nicht geben
function straighten(world, img, side) {
  const [s, e, h] = [J[side + 'Sh'], J[side + 'El'], J[side + 'Wr']], flat = (p, a, b) => Math.hypot(p[a][0] - p[b][0], p[a][1] - p[b][1]);
  const all = img.map((p) => flat(p, s, e) + flat(p, e, h)).sort((a, b) => a - b), full = all[Math.floor(all.length * 0.9)];
  return world.map((w, i) => {
    const p = img[i], u = Math.min(1, Math.max(0, (flat(p, s, h) / full - 0.9) / 0.06)), k = u * u * (3 - 2 * u) * Math.min(1, Math.max(0, (Math.min(p[s][2], p[e][2], p[h][2]) - 0.3) / 0.3));
    if (!k) return w;
    const xy = (j) => p[j].slice(0, 2), here = 180 - angleAt(w[s], w[e], w[h]), seen = 180 - angleAt(xy(s), xy(e), xy(h));
    if (seen >= here) return w;
    const bend = rad(here + (seen - here) * k), l1 = dist(w[s], w[e]), l2 = dist(w[e], w[h]);
    return reachArm(w, side, add(w[s], mul(unit(sub(w[h], w[s])), Math.sqrt(l1 * l1 + l2 * l2 + 2 * l1 * l2 * Math.cos(bend)))));
  });
}

export function sampleAt(series, idx) {
  const i = Math.floor(idx), u = idx - i, a = series[i], b = series[Math.min(series.length - 1, i + 1)];
  return a.map((p, j) => p.map((v, d) => v + (b[j][d] - v) * u));
}
